import { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import type { EventRow } from "./types";
import type { ReadinessItem } from "./pairings";
import { capsStyle, colors, buttonStyle, ghostButtonStyle, linkStyle } from "./ui";

// Review & share (spec §9), as two pieces of the setup screen: the readiness
// checklist and the invite block. The share link, event code and QR are live
// from the moment the event exists, so nothing here blocks sharing.

function shareUrl(code: string): string {
  const base = window.location.href.split("#")[0];
  return `${base}#/j/${code}`;
}

/** QR rendered as inline SVG from the module matrix — no canvas, no network,
 *  crisp at any size and printable. */
function QrCode({ value, size = 168 }: { value: string; size?: number }) {
  const path = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      }
    }
    return { d, n };
  }, [value]);
  const quiet = 2; // modules of quiet zone
  const box = path.n + quiet * 2;
  return (
    <svg
      role="img"
      aria-label="QR code for the join link"
      width={size}
      height={size}
      viewBox={`${-quiet} ${-quiet} ${box} ${box}`}
      shapeRendering="crispEdges"
      style={{ background: "#fff", borderRadius: 4 }}
    >
      <path d={path.d} fill={colors.text} />
    </svg>
  );
}

/** Where each checklist line takes you on the setup screen. */
const SECTION_FOR: Record<string, string> = {
  rounds: "setup-rounds",
  scorecards: "setup-rounds",
  roster: "setup-teams",
  teams: "setup-teams",
  pairings: "setup-pairings",
};

/** The setup checklist: what is set and what can wait. Each line jumps to the
 *  section that fixes it. Nothing here blocks sharing the invite. */
export function SetupChecklist({ items }: { items: ReadinessItem[] | null }) {
  if (items === null) {
    return <p style={{ color: colors.muted, fontSize: 14, margin: 0 }}>Checking setup…</p>;
  }
  return (
    <ul style={{ listStyle: "none", padding: 0, margin: 0, borderBottom: `1px solid ${colors.border}` }}>
      {items.map((item) => (
        <li key={item.id} style={{ borderTop: `1px solid ${colors.border}` }}>
          <button
            type="button"
            onClick={() =>
              document
                .getElementById(SECTION_FOR[item.id] ?? "setup-rounds")
                ?.scrollIntoView({ behavior: "smooth", block: "start" })
            }
            style={{
              display: "flex",
              gap: 14,
              alignItems: "center",
              width: "100%",
              padding: "14px 0",
              border: "none",
              background: "none",
              color: "inherit",
              font: "inherit",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                flex: "none",
                width: 18,
                height: 18,
                borderRadius: 999,
                border: `1px solid ${item.ok ? colors.good : colors.muted}`,
                background: item.ok ? colors.good : "transparent",
                color: colors.surface,
                fontSize: 11,
                lineHeight: "17px",
                textAlign: "center",
              }}
            >
              {item.ok ? "✓" : ""}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 16, fontWeight: 500 }}>
                {item.label}
                <span style={{ position: "absolute", left: -9999 }}>
                  {item.ok ? ", done" : ", to do"}
                </span>
              </span>
              <span style={{ display: "block", fontSize: 13, color: colors.muted, marginTop: 2 }}>
                {item.detail}
              </span>
            </span>
            <span aria-hidden="true" style={{ color: colors.muted }}>
              ↓
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The invite: code, link and QR. Live from the moment the event exists and
 *  available at every stage, so it sits on the screen's one colour block. */
export function InviteBlock({ event }: { event: EventRow }) {
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const url = shareUrl(event.join_code);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: event.name, text: `Join ${event.name}`, url });
    } catch {
      /* dismissed: nothing to do */
    }
  };

  return (
    <section style={{ background: colors.sky, color: colors.text, padding: "22px 24px 24px" }}>
      <div style={{ ...capsStyle, color: colors.skyMuted }}>Invite code</div>
      <div
        style={{
          fontSize: 52,
          fontWeight: 400,
          letterSpacing: "0.06em",
          lineHeight: 1,
          margin: "12px 0 10px",
        }}
      >
        {event.join_code}
      </div>
      <p style={{ fontSize: 13, color: colors.skyMuted, margin: 0, lineHeight: 1.5 }}>
        Players open the link, tap their name and they are in. No account needed.
      </p>
      <div style={{ fontSize: 13, color: colors.skyMuted, wordBreak: "break-all", marginTop: 8 }}>
        {url}
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 18, flexWrap: "wrap" }}>
        <button type="button" onClick={() => void copy()} style={{ ...buttonStyle, flex: 1 }}>
          {copied ? "Copied" : "Copy invite link"}
        </button>
        {canShare && (
          <button type="button" onClick={() => void share()} style={ghostButtonStyle}>
            Share
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setShowQr((v) => !v)}
        aria-expanded={showQr}
        style={{ ...linkStyle, color: colors.skyMuted, marginTop: 16 }}
      >
        {showQr ? "Hide QR code" : "Show QR code"}
      </button>
      {showQr && (
        <div style={{ marginTop: 14 }}>
          <QrCode value={url} />
        </div>
      )}
    </section>
  );
}
