import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ensureSession,
  getEventByCode,
  claimSlot,
  addSelf,
  listEventPlayers,
  updateEventPlayer,
  type JoinEventInfo,
  type JoinRosterEntry,
} from "./api";
import {
  Page,
  Screen,
  TopBar,
  Rings,
  colors,
  headlineStyle,
  answerStyle,
  capsStyle,
  inputStyle,
  labelStyle,
  buttonStyle,
  linkStyle,
} from "./ui";

// The player join flow (O-92) — what the share link opens. No account, no
// email, no install: an anonymous session is created silently, the player
// taps their name (or adds themselves), and they're bound to the roster slot.
// The 4-digit rejoin PIN is their recovery: it re-binds the slot on a new
// phone / cleared browser, and resolves "two guys tapped Mike".
//
// Players enter their own handicap as they join: required when adding
// yourself, and a confirm step after tapping a pre-entered name (prefilled
// with whatever the organizer put down). The organizer can still correct it
// on the roster. The confirm step only appears before the first round starts:
// after that a player's handicap is locked and only the organizer changes it.

/** Parse a handicap index. Throws a readable message when it isn't one. */
function parseHandicap(raw: string): number {
  const text = raw.trim().replace(",", ".");
  // A "plus" handicap is better than scratch, stored as a negative index.
  const h = text.startsWith("+") ? -Number(text.slice(1)) : Number(text);
  if (text === "" || !Number.isFinite(h) || h < -10 || h > 54) {
    throw new Error("Enter your handicap as a number between +10 and 54, like 12.4.");
  }
  return Math.round(h * 10) / 10;
}

interface Joined {
  playerId: string;
  name: string;
  pin: string;
}

function storageKey(code: string): string {
  return `tp-join-${code}`;
}

function loadJoined(code: string): Joined | null {
  try {
    const raw = localStorage.getItem(storageKey(code));
    return raw ? (JSON.parse(raw) as Joined) : null;
  } catch {
    return null;
  }
}

export default function JoinPage() {
  const { code = "" } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [info, setInfo] = useState<JoinEventInfo | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<Joined | null>(() => loadJoined(code));

  // Sub-flows: claiming a taken slot (PIN), or adding yourself.
  const [pinFor, setPinFor] = useState<JoinRosterEntry | null>(null);
  const [pin, setPin] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [hcp, setHcp] = useState("");
  const [busy, setBusy] = useState(false);
  // Set after a name is claimed: the slot is theirs, the handicap is next.
  const [hcpFor, setHcpFor] = useState<(Joined & { was: string }) | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      await ensureSession();
      const data = await getEventByCode(code);
      if (active) setInfo(data);
    })().catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [code]);

  const finish = (playerId: string, playerName: string, rejoinPin: string) => {
    const j = { playerId, name: playerName, pin: rejoinPin };
    setJoined(j);
    try {
      localStorage.setItem(storageKey(code), JSON.stringify(j));
    } catch {
      /* private mode — the state still lives for this visit */
    }
    setPinFor(null);
    setAddOpen(false);
  };

  const claim = async (entry: JoinRosterEntry, withPin?: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await claimSlot(code, entry.id, withPin);
      // Prefill with what the organizer entered, if anything. Not being able
      // to read it is fine: the player types theirs either way.
      let current = "";
      try {
        const me = (await listEventPlayers(res.event_id)).find((p) => p.id === res.player_id);
        if (me?.handicap != null) current = String(me.handicap);
      } catch {
        current = "";
      }
      // Once the first round has started, an existing handicap is locked for
      // players (the database enforces it), so there is nothing to confirm.
      // A slot with no handicap can still be given one.
      if (info?.event.status !== "draft" && current !== "") {
        finish(res.player_id, entry.name, res.rejoin_pin);
        return;
      }
      setHcp(current);
      setPinFor(null);
      setHcpFor({ playerId: res.player_id, name: entry.name, pin: res.rejoin_pin, was: current });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        /already claimed/i.test(msg)
          ? "That PIN doesn't match. Double-check it, or ask the organizer."
          : msg,
      );
    } finally {
      setBusy(false);
    }
  };

  const submitHandicap = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !hcpFor) return;
    setBusy(true);
    setError(null);
    try {
      await updateEventPlayer(hcpFor.playerId, { handicap: parseHandicap(hcp) });
      const done = hcpFor;
      setHcpFor(null);
      setHcp("");
      finish(done.playerId, done.name, done.pin);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const submitAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const h = parseHandicap(hcp);
      const res = await addSelf(code, name, h);
      finish(res.player_id, name.trim(), res.rejoin_pin);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // ---- Render states -------------------------------------------------------
  // Italic rule (ui.tsx): only "not found" and the player's name on "You're
  // in" are answers. The roster and the forms stay plain.

  const lead = { margin: 0, color: colors.muted, fontSize: 15, lineHeight: 1.45 } as const;
  const column = { padding: "40px 24px 24px", display: "flex", flexDirection: "column", gap: 20 } as const;

  if (error && info === undefined) {
    // Couldn't even boot (bad config / anon sign-in disabled / network).
    return (
      <Screen>
        <TopBar back={{ to: "/welcome", label: "Front door" }} right="Tournament Pass" />
        <div style={{ ...column, paddingTop: 96 }}>
          <h1 style={headlineStyle}>Can't open this invite</h1>
          <p role="alert" style={{ ...lead, color: colors.danger }}>{error}</p>
        </div>
      </Screen>
    );
  }

  if (info === undefined) {
    return (
      <Page center>
        <p style={{ color: colors.muted, textAlign: "center" }}>Opening invite…</p>
      </Page>
    );
  }

  if (info === null) {
    return (
      <Screen>
        <TopBar back={{ to: "/welcome", label: "Front door" }} right="Tournament Pass" />
        <div style={{ ...column, paddingTop: 96 }}>
          <h1 style={headlineStyle}>
            Invite <span style={answerStyle}>not found</span>
          </h1>
          <p style={lead}>
            The code{" "}
            <strong style={{ color: colors.text, fontWeight: 500, letterSpacing: "0.06em" }}>{code}</strong>{" "}
            isn't recognized. Ask the organizer to re-send the link, or try typing the code again.
          </p>
          <button type="button" style={buttonStyle} onClick={() => navigate("/welcome")}>
            Enter a code
          </button>
        </div>
      </Screen>
    );
  }

  if (info.event.status === "final") {
    return (
      <Screen>
        <TopBar back={{ to: "/welcome", label: "Front door" }} right="Tournament Pass" />
        <div style={{ ...column, paddingTop: 96 }}>
          <h1 style={headlineStyle}>{info.event.name}</h1>
          <p style={lead}>This event has ended.</p>
        </div>
      </Screen>
    );
  }

  if (joined) {
    return (
      <Screen tone="pine">
        <Rings />
        <TopBar dark right={info.event.name} />
        <div style={{ position: "relative", padding: "64px 24px 0", display: "flex", flexDirection: "column", gap: 20 }}>
          <h1 style={{ ...headlineStyle, fontSize: 58 }}>
            You're in,
            <br />
            <span style={answerStyle}>{joined.name}</span>
          </h1>
          <p style={{ ...lead, maxWidth: 290, color: colors.onDarkMuted }}>
            You're on the roster and ready to score.
          </p>
        </div>
        <div style={{ position: "relative", marginTop: "auto", padding: "48px 24px 24px", display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ borderTop: `1px solid ${colors.darkLine}`, paddingTop: 18, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={capsStyle}>Your rejoin PIN</div>
            <div style={{ fontSize: 76, fontWeight: 400, lineHeight: 0.95, letterSpacing: "0.04em" }}>{joined.pin}</div>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45, color: colors.onDarkMuted }}>
              Keep this. It gets your spot back as {joined.name} on a new phone or after
              clearing your browser.
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <button
              type="button"
              style={{ ...buttonStyle, background: colors.onDark, color: colors.text }}
              onClick={() => navigate(`/e/${info.event.id}`)}
            >
              Go to the event
            </button>
            <button
              type="button"
              style={{ ...linkStyle, color: colors.onDarkMuted, alignSelf: "center", padding: "6px 0" }}
              onClick={() => {
                localStorage.removeItem(storageKey(code));
                setJoined(null);
              }}
            >
              Not you? Choose a different name
            </button>
          </div>
        </div>
      </Screen>
    );
  }

  if (hcpFor) {
    return (
      <Screen>
        <TopBar right={info.event.name} />
        <div style={column}>
          <h1 style={headlineStyle}>Your handicap</h1>
          <p style={lead}>
            {hcpFor.was
              ? `${hcpFor.name}, you're down as ${hcpFor.was}. Change it if that's off.`
              : `${hcpFor.name}, enter your handicap index.`}{" "}
            It sets the strokes you give or get in each match.
          </p>
          <form onSubmit={submitHandicap} style={{ display: "flex", flexDirection: "column" }}>
            <label style={{ ...labelStyle, marginTop: 0 }} htmlFor="join-my-hcp">Handicap</label>
            <input
              id="join-my-hcp"
              style={{ ...inputStyle, fontSize: 28 }}
              value={hcp}
              onChange={(e) => setHcp(e.target.value)}
              placeholder="12.4"
              inputMode="decimal"
              autoFocus
              required
            />
            <p style={{ ...lead, fontSize: 13, marginTop: 10 }}>
              No official handicap? Enter your best guess. The organizer can adjust it.
            </p>
            {error && <p role="alert" style={{ color: colors.danger, fontSize: 14, margin: "14px 0 0" }}>{error}</p>}
            <button
              type="submit"
              disabled={busy || !hcp.trim()}
              style={{ ...buttonStyle, marginTop: 24, opacity: busy || !hcp.trim() ? 0.6 : 1 }}
            >
              {busy ? "Saving…" : "Save and continue"}
            </button>
          </form>
        </div>
      </Screen>
    );
  }

  if (pinFor) {
    const back = () => {
      setPinFor(null);
      setPin("");
      setError(null);
    };
    return (
      <Screen>
        <TopBar right={info.event.name} />
        <div style={column}>
          <h1 style={headlineStyle}>That spot is taken</h1>
          <p style={lead}>
            <strong style={{ color: colors.text, fontWeight: 500 }}>{pinFor.name}</strong> already joined
            on another device. If that's you, enter your 4-digit rejoin PIN to move it here.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void claim(pinFor, pin);
            }}
            style={{ display: "flex", flexDirection: "column" }}
          >
            <label style={{ ...labelStyle, marginTop: 0 }} htmlFor="join-pin">Rejoin PIN</label>
            <input
              id="join-pin"
              style={{ ...inputStyle, letterSpacing: "0.3em", fontSize: 28 }}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              inputMode="numeric"
              placeholder="0000"
              autoFocus
            />
            {error && <p role="alert" style={{ color: colors.danger, fontSize: 14, margin: "14px 0 0" }}>{error}</p>}
            <button
              type="submit"
              disabled={busy || pin.length !== 4}
              style={{ ...buttonStyle, marginTop: 24, opacity: busy || pin.length !== 4 ? 0.6 : 1 }}
            >
              {busy ? "Checking…" : "Rejoin"}
            </button>
          </form>
          <button type="button" style={{ ...linkStyle, alignSelf: "center" }} onClick={back}>
            Back
          </button>
        </div>
      </Screen>
    );
  }

  if (addOpen) {
    return (
      <Screen>
        <TopBar right={info.event.name} />
        <div style={column}>
          <h1 style={headlineStyle}>Add yourself</h1>
          <p style={lead}>Not on the roster? Join anyway. The organizer will put you on a team.</p>
          <form onSubmit={submitAdd} style={{ display: "flex", flexDirection: "column" }}>
            <label style={{ ...labelStyle, marginTop: 0 }} htmlFor="join-name">Your name</label>
            <input
              id="join-name"
              style={inputStyle}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Mike"
              autoFocus
              required
            />
            <label style={labelStyle} htmlFor="join-hcp">Handicap</label>
            <input
              id="join-hcp"
              style={inputStyle}
              value={hcp}
              onChange={(e) => setHcp(e.target.value)}
              placeholder="12.4"
              inputMode="decimal"
              required
            />
            <p style={{ ...lead, fontSize: 13, marginTop: 10 }}>
              No official handicap? Enter your best guess. The organizer can adjust it.
            </p>
            {error && <p role="alert" style={{ color: colors.danger, fontSize: 14, margin: "14px 0 0" }}>{error}</p>}
            <button
              type="submit"
              disabled={busy || !name.trim() || !hcp.trim()}
              style={{
                ...buttonStyle,
                marginTop: 24,
                opacity: busy || !name.trim() || !hcp.trim() ? 0.6 : 1,
              }}
            >
              {busy ? "Joining…" : "Join event"}
            </button>
          </form>
          <button
            type="button"
            style={{ ...linkStyle, alignSelf: "center" }}
            onClick={() => {
              setAddOpen(false);
              setError(null);
            }}
          >
            Cancel
          </button>
        </div>
      </Screen>
    );
  }

  const joinedCount = info.players.filter((p) => p.claimed).length;

  return (
    <Screen>
      <div
        style={{
          background: colors.accent,
          color: colors.onDark,
          padding: "22px 24px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 34,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ ...capsStyle, fontSize: 12, letterSpacing: "0.24em" }}>Tournament Pass</div>
          <div style={{ fontSize: 13, color: colors.onDarkMuted }}>You're invited</div>
        </div>
        <h1 style={headlineStyle}>{info.event.name}</h1>
        <div style={{ fontSize: 13, color: colors.onDarkMuted }}>
          {info.players.length} players · no account needed
        </div>
      </div>

      <div style={{ padding: "20px 24px 0", flex: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 10 }}>
          <div style={{ ...capsStyle, color: colors.muted }}>Tap your name</div>
          {info.players.length > 0 && (
            <span style={{ fontSize: 13, color: colors.muted }}>
              {joinedCount} of {info.players.length} joined
            </span>
          )}
        </div>
        {info.players.length === 0 && (
          <p style={{ ...lead, fontSize: 14, borderTop: `1px solid ${colors.border}`, paddingTop: 14 }}>
            No names on the list yet. Add yourself below.
          </p>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", columnGap: 24 }}>
          {info.players.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={busy}
              onClick={() => {
                setError(null);
                if (p.claimed) {
                  setPinFor(p);
                  setPin("");
                } else {
                  void claim(p);
                }
              }}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                minHeight: 48,
                padding: "0 2px",
                background: "none",
                border: "none",
                borderTop: `1px solid ${colors.border}`,
                fontFamily: "inherit",
                fontSize: 17,
                fontWeight: p.claimed ? 400 : 500,
                color: p.claimed ? colors.muted : colors.text,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
              {p.claimed && <span style={{ fontSize: 12, color: colors.muted }}>joined</span>}
            </button>
          ))}
        </div>
        {error && <p role="alert" style={{ color: colors.danger, fontSize: 14, marginTop: 14 }}>{error}</p>}
      </div>

      <div
        style={{
          margin: "24px 24px 20px",
          paddingTop: 14,
          borderTop: `1px solid ${colors.border}`,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
        }}
      >
        <button
          type="button"
          style={{ ...linkStyle, color: colors.text, fontWeight: 500 }}
          onClick={() => {
            setError(null);
            setHcp("");
            setAddOpen(true);
          }}
        >
          Not on the list? Add me
        </button>
        <Link to="/login" state={{ from: `/j/${code}` }} style={linkStyle}>
          Sign in
        </Link>
      </div>
    </Screen>
  );
}
