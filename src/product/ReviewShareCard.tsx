import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import qrcode from "qrcode-generator";
import type { EventRow } from "./types";
import type { ReadinessItem } from "./pairings";
import { Card, colors, serifItalicStyle, buttonStyle, ghostButtonStyle } from "./ui";

// Wizard step 5 — Review & share (spec §9). The readiness checklist says what
// is set and what can wait until the day; the share link, event code and QR
// are live from the moment the event exists, so nothing here blocks sharing.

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
      style={{ background: "#fff", borderRadius: 10, border: `1px solid ${colors.border}` }}
    >
      <path d={path.d} fill={colors.text} />
    </svg>
  );
}

export default function ReviewShareCard({
  event,
  items,
}: {
  event: EventRow;
  /** null while the event's rounds/roster are still loading. */
  items: ReadinessItem[] | null;
}) {
  const [copied, setCopied] = useState(false);
  const url = shareUrl(event.join_code);
  const pending = items?.filter((i) => !i.ok).length ?? 0;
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
      /* dismissed — nothing to do */
    }
  };

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>Review &amp; share</div>
        {items && event.status === "draft" && (
          <span style={{ ...serifItalicStyle, fontSize: 13, color: pending ? colors.orange : colors.good }}>
            {pending ? `${pending} to go` : "ready to play"}
          </span>
        )}
      </div>

      {items === null ? (
        <p style={{ color: colors.muted, fontSize: 14, margin: "12px 0 0" }}>Checking setup…</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0" }}>
          {items.map((item) => (
            <li
              key={item.id}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                padding: "8px 0",
                borderTop: `1px solid ${colors.border}`,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  flex: "none",
                  width: 20,
                  height: 20,
                  borderRadius: 999,
                  border: `1.5px solid ${item.ok ? colors.good : colors.border}`,
                  background: item.ok ? colors.good : "transparent",
                  color: colors.surface,
                  fontSize: 12,
                  fontWeight: 700,
                  lineHeight: "18px",
                  textAlign: "center",
                  marginTop: 1,
                }}
              >
                {item.ok ? "✓" : ""}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  {item.label}
                  <span style={{ position: "absolute", left: -9999 }}>
                    {item.ok ? " — done" : " — to do"}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: colors.muted, marginTop: 1 }}>{item.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div
        style={{
          borderTop: `1px solid ${colors.border}`,
          marginTop: 4,
          paddingTop: 14,
          display: "flex",
          gap: 16,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <QrCode value={url} />
        <div style={{ flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 13, color: colors.muted, marginBottom: 6 }}>
            Share link — anyone with this can join
          </div>
          <div
            style={{
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 13,
              color: colors.text,
              wordBreak: "break-all",
              marginBottom: 8,
            }}
          >
            {url}
          </div>
          <div style={{ fontSize: 13, color: colors.muted }}>
            Event code:{" "}
            <span style={{ color: colors.text, fontWeight: 700, letterSpacing: "0.08em" }}>
              {event.join_code}
            </span>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <button type="button" onClick={() => void copy()} style={buttonStyle}>
          {copied ? "Copied ✓" : "Copy link"}
        </button>
        {canShare && (
          <button type="button" onClick={() => void share()} style={ghostButtonStyle}>
            Share…
          </button>
        )}
        <Link to={`/e/${event.id}`} style={{ textDecoration: "none" }}>
          <button type="button" style={ghostButtonStyle}>
            Open scoring view
          </button>
        </Link>
      </div>
    </Card>
  );
}
