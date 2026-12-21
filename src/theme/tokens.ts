// The one source for the look: palette and type. The product surface reads
// these through src/product/ui.tsx; main.tsx also publishes them as --tp-*
// CSS variables so stylesheet-driven screens can move onto the same values.

export const palette = {
  paper: "#efe9d9", // page ground
  cream: "#f6f0e0", // light type on a dark ground, raised panels
  ink: "#232a22", // text, primary buttons
  muted: "#646050", // secondary text (4.5:1 on paper)
  line: "#d8d0bb", // hairlines
  pine: "#2b4535", // lead colour: bands, brand screens
  pineLine: "#476150", // hairlines and decoration on pine
  pineMuted: "#c5d2c6", // secondary text on pine
  burgundy: "#6e2433", // warm accent: results, live, errors
  sky: "#b5cbd3", // the one inset block (active round, invite)
  skyMuted: "#34444a", // secondary text on sky
  sand: "#d6c497", // second team, quiet highlights
} as const;

export const fonts = {
  sans: '"Inter Tight", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: '"Instrument Serif", Georgia, serif',
} as const;

/** Publish the tokens as CSS custom properties on <html>. */
export function applyThemeVars(root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(palette)) {
    root.style.setProperty(`--tp-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value);
  }
  root.style.setProperty("--tp-font-sans", fonts.sans);
  root.style.setProperty("--tp-font-serif", fonts.serif);
}

/** Team colours saved before the redesign (the old orange and greens), mapped
 *  to their place in the new palette. Stored data is left alone: rewriting it
 *  would mean a new STATE_VERSION, which wipes scores. Anything else (a colour
 *  an organizer picked) passes through. */
const LEGACY_TEAM_COLORS: Record<string, string> = {
  "#de4f2c": palette.burgundy,
  "#2e6b3e": palette.pine,
  "#1e4a2b": palette.pine,
};

export function brandTeamColor(color: string): string {
  return LEGACY_TEAM_COLORS[color.toLowerCase()] ?? color;
}
