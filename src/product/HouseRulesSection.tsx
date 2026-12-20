import { useEffect, useMemo, useRef, useState } from "react";
import { FORMAT_REGISTRY, resolveFormatRules } from "../scoring/formats";
import { SIDEGAME_REGISTRY, resolveSideGameRules } from "../scoring/sidegames";
import { RuleCard } from "../pages/SettingsHouseRulesPage";
import type { Format, HouseRules, Rules } from "../types";
import { getEventHouseRules, saveEventHouseRules, type RoundWithGame } from "./api";
import { Card, colors, serifItalicStyle, ghostButtonStyle } from "./ui";

// House rules (spec §6) — the same schema-driven controls as v1's House Rules
// page, scoped to the formats this event actually plays plus the side games.
// Stored as one event-wide games row. Editable while the event is a draft;
// locks when the first round starts (the database enforces it too).

const EMPTY: HouseRules = { formats: {}, sideGames: {} };

function overrideCount(hr: HouseRules): number {
  const count = (group: Record<string, Rules> | undefined) =>
    Object.values(group ?? {}).reduce((n, r) => n + Object.keys(r).length, 0);
  return count(hr.formats) + count(hr.sideGames);
}

export default function HouseRulesSection({
  eventId,
  rounds,
  editable,
}: {
  eventId: string;
  rounds: RoundWithGame[];
  editable: boolean;
}) {
  const [rules, setRules] = useState<HouseRules | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getEventHouseRules(eventId)
      .then((hr) => active && setRules(hr ?? EMPTY))
      .catch((err) => active && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      active = false;
    };
  }, [eventId]);

  // Steppers fire quickly; saves are chained so they land in order and the
  // last tap always wins.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const commit = (next: HouseRules) => {
    setRules(next);
    setError(null);
    pending.current += 1;
    setSaving(true);
    queue.current = queue.current
      .then(() => saveEventHouseRules(eventId, next))
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
        // Re-read so the controls show what's actually stored.
        return getEventHouseRules(eventId)
          .then((hr) => setRules(hr ?? EMPTY))
          .catch(() => {});
      })
      .finally(() => {
        pending.current -= 1;
        if (pending.current === 0) setSaving(false);
      });
  };

  // Only the formats this event's rounds use, in round order.
  const formats = useMemo(() => {
    const ids: Format[] = [];
    for (const { game } of rounds) {
      const id = game?.type as Format | undefined;
      if (id && FORMAT_REGISTRY[id] && !ids.includes(id)) ids.push(id);
    }
    return ids.map((id) => FORMAT_REGISTRY[id]);
  }, [rounds]);

  const custom = rules ? overrideCount(rules) : 0;
  const summary =
    rules === null
      ? "Loading…"
      : custom === 0
        ? "Playing the default rules"
        : `${custom} custom setting${custom === 1 ? "" : "s"}`;

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>House rules</div>
          <div style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>
            {summary}
            {!editable && " · locked"}
            {saving && <span style={serifItalicStyle}> · saving…</span>}
          </div>
        </div>
        {rules !== null && (
          <button
            type="button"
            style={{ ...ghostButtonStyle, fontSize: 12 }}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Done" : editable ? "Edit" : "View"}
          </button>
        )}
      </div>

      {open && rules && (
        <div style={{ marginTop: 12 }}>
          <p style={{ color: colors.muted, fontSize: 13, lineHeight: 1.5, margin: 0 }}>
            {editable
              ? "Point values and handicap settings for this event. They lock the moment the first round starts."
              : "The event is underway, so the rules are frozen for fairness."}
          </p>

          {formats.length === 0 && (
            <p style={{ color: colors.muted, fontSize: 13, margin: "10px 0 0" }}>
              Set a round's format to see its rules here.
            </p>
          )}
          {formats.map((plugin) => (
            <RuleCard
              key={plugin.id}
              title={plugin.labels.long}
              schema={plugin.rulesSchema}
              rules={resolveFormatRules(plugin.id, rules)}
              defaults={plugin.defaultRules}
              disabled={!editable}
              onChange={(patch) =>
                commit({
                  ...rules,
                  formats: {
                    ...rules.formats,
                    [plugin.id]: { ...(rules.formats[plugin.id] ?? {}), ...patch },
                  },
                })
              }
            />
          ))}

          {Object.values(SIDEGAME_REGISTRY).map((plugin) => (
            <RuleCard
              key={plugin.id}
              title={plugin.label}
              schema={plugin.rulesSchema}
              rules={resolveSideGameRules(plugin.id, rules)}
              defaults={plugin.defaultRules}
              disabled={!editable}
              onChange={(patch) =>
                commit({
                  ...rules,
                  sideGames: {
                    ...(rules.sideGames ?? {}),
                    [plugin.id]: { ...(rules.sideGames?.[plugin.id] ?? {}), ...patch },
                  },
                })
              }
            />
          ))}

          {editable && custom > 0 && (
            <button
              type="button"
              style={{ ...ghostButtonStyle, fontSize: 12, marginTop: 14, color: colors.danger }}
              onClick={() => {
                if (window.confirm("Reset every house rule to its default?")) commit(EMPTY);
              }}
            >
              Reset to defaults
            </button>
          )}
        </div>
      )}

      {error && <p style={{ color: colors.danger, fontSize: 13, marginTop: 12 }}>{error}</p>}
    </Card>
  );
}
