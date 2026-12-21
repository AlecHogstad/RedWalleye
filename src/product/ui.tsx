import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { palette, fonts } from "../theme/tokens";

// Product surface styling. Values come from src/theme/tokens.ts.
//
// The language: light grotesk headlines, hairline rows instead of cards, one
// colour moment per screen, pill buttons in sentence case.
//
// The italic serif (`answerStyle`) has a rule:
//   1. It marks the answer — the result, margin or status the screen exists
//      to tell you ("by three", "not found", the player's name on "You're in").
//   2. One per screen at most, at headline size only.
//   3. Screens where you do something (forms, lists, settings) stay plain.
//   4. Never inside a proper name such as the event title.
//   5. One brand exception: the promise on the front door.

export const colors = {
  bg: palette.paper,
  surface: palette.cream,
  surface2: palette.paper,
  border: palette.line,
  text: palette.ink,
  muted: palette.muted,
  accent: palette.pine, // lead colour
  warm: palette.burgundy, // live / emphasis
  danger: palette.burgundy,
  good: palette.pine,
  sky: palette.sky,
  skyMuted: palette.skyMuted,
  sand: palette.sand,
  onDark: palette.cream,
  onDarkMuted: palette.pineMuted,
  darkLine: palette.pineLine,
};

/** Small headings inside a screen (section titles, card titles). */
export const displayStyle: CSSProperties = {
  fontFamily: fonts.sans,
  fontWeight: 500,
  letterSpacing: "-0.015em",
};

/** The big light headline — one per screen. */
export const headlineStyle: CSSProperties = {
  fontFamily: fonts.sans,
  fontWeight: 300,
  fontSize: 44,
  lineHeight: 0.98,
  letterSpacing: "-0.045em",
  margin: 0,
};

/** The italic serif. See the rule at the top of this file before using it. */
export const answerStyle: CSSProperties = {
  fontFamily: fonts.serif,
  fontStyle: "italic",
  fontWeight: 400,
  fontSize: "1.08em",
  letterSpacing: "-0.01em",
};

/** Legacy hint voice. Now plain: hints are not "the answer". */
export const serifItalicStyle: CSSProperties = {};

/** Spaced capitals for section labels and the wordmark. */
export const capsStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.2em",
};

export const inputStyle: CSSProperties = {
  width: "100%",
  padding: "8px 0 10px",
  borderRadius: 0,
  border: "none",
  borderBottom: `1px solid ${colors.text}`,
  background: "transparent",
  color: colors.text,
  fontFamily: fonts.sans,
  fontSize: 18,
  boxSizing: "border-box",
};

export const labelStyle: CSSProperties = {
  ...capsStyle,
  display: "block",
  color: colors.muted,
  margin: "20px 0 2px",
};

export const buttonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "16px 22px",
  borderRadius: 999,
  border: "none",
  background: colors.text,
  color: colors.surface,
  fontFamily: fonts.sans,
  fontSize: 15,
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "none",
  boxSizing: "border-box",
};

export const ghostButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  padding: "15px 22px",
  borderRadius: 999,
  border: "1px solid currentColor",
  background: "transparent",
  color: colors.text,
  fontFamily: fonts.sans,
  fontSize: 15,
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "none",
  boxSizing: "border-box",
};

/** A quiet text link (footers, "Not now"). */
export const linkStyle: CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  color: colors.muted,
  fontFamily: fonts.sans,
  fontSize: 14,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: 3,
};

/** A quiet text action on a row ("Edit", "Remove", "Rename"). Rows carry one
 *  filled pill at most; everything else is one of these. */
export const actionStyle: CSSProperties = {
  background: "none",
  border: "none",
  padding: "12px 0 12px 14px",
  color: colors.text,
  fontFamily: fonts.sans,
  fontSize: 14,
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: 3,
  textDecorationThickness: 1,
  whiteSpace: "nowrap",
};

/** The one filled action on a row ("Start round"). */
export const smallButtonStyle: CSSProperties = {
  ...buttonStyle,
  padding: "10px 16px",
  fontSize: 14,
  whiteSpace: "nowrap",
};

/** Spaced-caps title for a section of a longer screen. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 style={{ ...capsStyle, color: colors.muted, margin: 0, fontFamily: fonts.sans }}>
      {children}
    </h2>
  );
}

/** Full-height page. `center` vertically centers a narrow column (short
 *  states); otherwise content is top-aligned in a max-width column. */
export function Page({
  children,
  center = false,
  maxWidth = 480,
}: {
  children: ReactNode;
  center?: boolean;
  maxWidth?: number;
}) {
  const wrap: CSSProperties = {
    minHeight: "100vh",
    background: colors.bg,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 15,
    fontVariantNumeric: "lining-nums tabular-nums",
    display: "flex",
    justifyContent: "center",
    alignItems: center ? "center" : "flex-start",
    padding: 24,
    boxSizing: "border-box",
  };
  return (
    <div style={wrap}>
      <div style={{ width: "100%", maxWidth, marginTop: center ? 0 : 16 }}>{children}</div>
    </div>
  );
}

/** A full-bleed screen: a column the width of a phone, no outer padding, so
 *  bands and brand screens can run edge to edge. */
export function Screen({
  children,
  tone = "paper",
}: {
  children: ReactNode;
  tone?: "paper" | "pine";
}) {
  const dark = tone === "pine";
  return (
    <div
      style={{
        minHeight: "100vh",
        background: dark ? colors.accent : colors.bg,
        display: "flex",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 480,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          background: dark ? colors.accent : colors.bg,
          color: dark ? colors.onDark : colors.text,
          fontFamily: fonts.sans,
          fontSize: 15,
          fontVariantNumeric: "lining-nums tabular-nums",
          overflow: "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** Top row: a way back on the left, the wordmark or context on the right. */
export function TopBar({
  back,
  right,
  dark = false,
}: {
  back?: { to: string; label: string };
  right?: ReactNode;
  dark?: boolean;
}) {
  return (
    <div
      style={{
        position: "relative",
        padding: "22px 24px 16px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        borderBottom: `1px solid ${dark ? colors.darkLine : colors.border}`,
      }}
    >
      {back ? (
        <Link
          to={back.to}
          style={{ fontSize: 14, textDecoration: "none", color: dark ? colors.onDarkMuted : colors.muted }}
        >
          ← {back.label}
        </Link>
      ) : (
        <span />
      )}
      <div style={{ ...capsStyle, fontSize: 12, letterSpacing: "0.24em" }}>{right}</div>
    </div>
  );
}

/** Fine concentric circles: decoration for brand screens only. */
export function Rings({ cx = 330, cy = 330 }: { cx?: number; cy?: number }) {
  return (
    <svg
      aria-hidden="true"
      width="100%"
      height="100%"
      viewBox="0 0 390 844"
      preserveAspectRatio="xMidYMin slice"
      fill="none"
      stroke={colors.darkLine}
      strokeWidth={1}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <circle cx={cx} cy={cy} r={150} />
      <circle cx={cx} cy={cy} r={260} strokeDasharray="3 5" />
      <circle cx={cx} cy={cy} r={380} />
    </svg>
  );
}

/** A section, separated by a hairline. (Cards are gone; the name stays so
 *  existing screens keep working.) */
export function Card({ children }: { children: ReactNode }) {
  return (
    <div style={{ borderTop: `1px solid ${colors.border}`, padding: "22px 0 26px" }}>{children}</div>
  );
}

export function StatusPill({ status }: { status: string }) {
  const tint: Record<string, string> = {
    draft: colors.muted,
    pending: colors.muted,
    active: colors.warm,
    final: colors.good,
  };
  const c = tint[status] ?? colors.muted;
  return (
    <span style={{ ...capsStyle, display: "inline-flex", alignItems: "center", gap: 6, color: c, whiteSpace: "nowrap" }}>
      {status === "active" ? "● live" : status}
    </span>
  );
}
