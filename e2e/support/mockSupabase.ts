import type { BrowserContext, Page, Route } from "@playwright/test";
import { ORGANIZER_EMAIL, ORGANIZER_ID, type MockDb } from "./fixtures";

// An in-memory stand-in for the product's Supabase project, served at the
// network layer. The app under test is the real build; only HTTP is faked.
//
// What it is: enough of the REST, RPC and auth surface for the product's
// screens, a default 1,000-row response cap like the real API, and a log of
// every request so tests can count them.
// What it is not: a security test. It applies no row-level security, so it
// says nothing about who may read or write what.

export const FAKE_URL = "https://fake.supabase.co";
export const AUTH_STORAGE_KEY = "tp-auth";

export interface LoggedRequest {
  at: number;
  kind: "auth" | "rest" | "rpc";
  method: string;
  target: string; // table, function or auth endpoint
  bytes: number;
  /** Rows the query matched before the response cap was applied. */
  matched?: number;
  returned?: number;
}

type Row = Record<string, unknown>;
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function makeSession(userId: string, opts: { anonymous?: boolean; email?: string } = {}) {
  const exp = Math.floor(Date.now() / 1000) + 36_000;
  const user = {
    id: userId, aud: "authenticated", role: "authenticated", email: opts.email,
    is_anonymous: Boolean(opts.anonymous), app_metadata: {}, user_metadata: {},
  };
  return {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: userId, exp, is_anonymous: Boolean(opts.anonymous), email: opts.email })}.sig`,
    refresh_token: "refresh", token_type: "bearer", expires_in: 36_000, expires_at: exp, user,
  };
}

const DEFAULTS: Record<string, Row> = {
  events: { status: "draft", payment_status: "unpaid" },
  event_players: { status: "active", claimed_by: null, team_id: null },
  rounds: { course_id: null, tee_id: null, matches_json: null, status: "pending" },
  scores: { pickup_flag: false },
};

export class MockSupabase {
  log: LoggedRequest[] = [];
  /** Rows returned per response at most. The real API defaults to 1,000. */
  maxRows = 1000;
  /** False imitates a database that does not have `event_changes` yet, so
   *  the app falls back to reading the tables. */
  changesFeed = true;
  /** When true every request fails at the network, as with no signal. */
  offline = false;
  /** When true, reads work but score writes fail at the network: a weak
   *  signal that loads pages and drops uploads. */
  dropScoreWrites = false;
  /** Return true for a score row the server should refuse (as a policy would). */
  refuseScore: ((row: Record<string, unknown>) => boolean) | null = null;
  /** Requests refused while offline (or aimed at a real host). */
  dropped: string[] = [];
  private seq = 0;
  private anon = 0;
  private pins = new Map<string, string>();

  constructor(public db: MockDb) {}

  /** Serve the mock to every page in the context, and keep the legacy app's
   *  real project (and any other real Supabase host) unreachable. */
  async attach(context: BrowserContext) {
    await context.route(/https:\/\/[^/]*supabase\.co\//, (route) => {
      const host = new URL(route.request().url()).host;
      const req = route.request();
      const scoreWrite = req.method() === "POST" && new URL(req.url()).pathname.endsWith("/scores");
      if (host !== new URL(FAKE_URL).host || this.offline || (scoreWrite && this.dropScoreWrites)) {
        this.dropped.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
        return route.abort("internetdisconnected");
      }
      return this.handle(route);
    });
    await context.routeWebSocket(/supabase\.co/, (ws) => ws.close());
  }

  /** Start a page already signed in, without walking the sign-in screens. */
  async signIn(target: BrowserContext | Page, userId = ORGANIZER_ID, opts: { anonymous?: boolean; email?: string } = { email: ORGANIZER_EMAIL }) {
    const session = makeSession(userId, opts);
    await target.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [AUTH_STORAGE_KEY, JSON.stringify(session)] as const);
  }

  clearLog() {
    this.log = [];
  }
  requests(kind?: LoggedRequest["kind"]) {
    return kind ? this.log.filter((r) => r.kind === kind) : this.log;
  }

  private async reply(route: Route, entry: Omit<LoggedRequest, "at" | "bytes">, body: unknown, status = 200) {
    const text = JSON.stringify(body);
    this.log.push({ ...entry, at: Date.now(), bytes: Buffer.byteLength(text) });
    const headers: Record<string, string> = { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" };
    // The real API reports the full match count when asked with Prefer: count=exact.
    if (entry.matched !== undefined && (route.request().headers()["prefer"] ?? "").includes("count=exact")) {
      const n = entry.returned ?? 0;
      headers["content-range"] = `${n ? `0-${n - 1}` : "*"}/${entry.matched}`;
    }
    await route.fulfill({ status, body: text, contentType: "application/json", headers });
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    }
    const token = (req.headers()["authorization"] ?? "").split(" ")[1] ?? "";
    let me: { sub?: string; is_anonymous?: boolean; email?: string } | null = null;
    try {
      me = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    } catch {
      me = null;
    }
    const body = () => {
      try {
        return (req.postDataJSON() ?? {}) as Row;
      } catch {
        return {} as Row;
      }
    };

    // --- auth ---------------------------------------------------------------
    if (url.pathname.startsWith("/auth/")) {
      const target = url.pathname.split("/").pop() ?? "";
      const entry = { kind: "auth" as const, method, target };
      if (target === "signup") {
        const b = body();
        const session = b.email ? makeSession(ORGANIZER_ID, { email: String(b.email) }) : makeSession(`anon-${++this.anon}`, { anonymous: true });
        return this.reply(route, entry, session);
      }
      if (target === "token") {
        const b = body();
        if (url.searchParams.get("grant_type") === "password") return this.reply(route, entry, makeSession(ORGANIZER_ID, { email: String(b.email ?? ORGANIZER_EMAIL) }));
        return this.reply(route, entry, makeSession(me?.sub ?? ORGANIZER_ID, { anonymous: me?.is_anonymous, email: me?.email }));
      }
      if (target === "user") {
        if (!me?.sub) return this.reply(route, entry, { message: "not signed in" }, 401);
        return this.reply(route, entry, { id: me.sub, aud: "authenticated", role: "authenticated", is_anonymous: Boolean(me.is_anonymous), email: me.email });
      }
      return this.reply(route, entry, {});
    }

    // --- functions ----------------------------------------------------------
    if (url.pathname.includes("/rpc/")) {
      const fn = url.pathname.split("/").pop() ?? "";
      const a = body();
      const entry = { kind: "rpc" as const, method, target: fn };
      if (fn === "event_changes") {
        if (!this.changesFeed) {
          return this.reply(route, entry, { code: "PGRST202", message: "Could not find the function public.event_changes in the schema cache" }, 404);
        }
        const event = this.db.events.find((e) => e.id === a.p_event_id);
        if (!event) return this.reply(route, entry, null);
        const of = (table: string) => (this.db[table] ?? []).filter((r) => r.event_id === event.id);
        const roundIds = new Set(of("rounds").map((r) => r.id));
        const since = a.p_since ? Date.parse(String(a.p_since)) : null;
        const inEvent = (this.db.scores ?? []).filter((r) => roundIds.has(r.round_id));
        const scores = inEvent.filter((r) => since === null || Date.parse(String(r.updated_at)) > since);
        const by = (col: string) => (x: Row, y: Row) => (String(x[col]) < String(y[col]) ? -1 : 1);
        return this.reply(route, { ...entry, matched: inEvent.length, returned: scores.length }, {
          server_time: new Date().toISOString(),
          event,
          teams: of("teams").sort(by("ordinal")),
          players: of("event_players").sort(by("created_at")),
          rounds: of("rounds"),
          games: of("games"),
          round_players: (this.db.round_players ?? []).filter((r) => roundIds.has(r.round_id)),
          scores,
        });
      }
      const ev = this.db.events.find((e) => e.join_code === a.p_code);
      if (fn === "get_event_by_code") {
        return this.reply(route, entry, ev ? {
          event: { id: ev.id, name: ev.name, status: ev.status },
          players: this.db.event_players.filter((p) => p.event_id === ev.id && p.status === "active").map((p) => ({ id: p.id, name: p.name, claimed: Boolean(p.claimed_by) })),
        } : null);
      }
      if (fn === "claim_slot" && ev) {
        const p = this.db.event_players.find((x) => x.id === a.p_player_id);
        if (!p) return this.reply(route, entry, { message: "No such player", code: "P0001" }, 400);
        const pin = this.pins.get(String(p.id));
        if (p.claimed_by && p.claimed_by !== me?.sub && a.p_pin !== pin) return this.reply(route, entry, { message: "Slot already claimed", code: "P0001" }, 400);
        p.claimed_by = me?.sub ?? null;
        if (!pin) this.pins.set(String(p.id), "4821");
        return this.reply(route, entry, { player_id: p.id, event_id: ev.id, rejoin_pin: this.pins.get(String(p.id)) });
      }
      if (fn === "add_self" && ev) {
        const p = { id: `added-${++this.seq}`, event_id: ev.id, name: a.p_name, handicap: a.p_handicap, team_id: null, claimed_by: me?.sub ?? null, status: "active", created_at: new Date().toISOString() };
        this.db.event_players.push(p);
        this.pins.set(p.id, "7306");
        return this.reply(route, entry, { player_id: p.id, event_id: ev.id, rejoin_pin: "7306" });
      }
      return this.reply(route, entry, { message: `mock: unknown function ${fn}` }, 404);
    }

    // --- tables -------------------------------------------------------------
    const table = url.pathname.split("/").pop() ?? "";
    if (!this.db[table]) this.db[table] = [];
    const entry = { kind: "rest" as const, method, target: table };
    let rows: Row[] = this.db[table];
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq.")) rows = rows.filter((r) => String(r[key]) === value.slice(3));
      else if (value.startsWith("gt.")) rows = rows.filter((r) => String(r[key]) > value.slice(3));
      else if (value.startsWith("neq.")) rows = rows.filter((r) => String(r[key]) !== value.slice(4));
      else if (value.startsWith("in.")) {
        const set = new Set(value.slice(4, -1).split(",").map((x) => x.replace(/"/g, "")));
        rows = rows.filter((r) => set.has(String(r[key])));
      } else if (value === "is.null") rows = rows.filter((r) => r[key] == null);
      else if (value === "not.is.null") rows = rows.filter((r) => r[key] != null);
    }

    if (method === "POST" && table === "scores" && this.refuseScore) {
      const posted = req.postDataJSON() as Row | Row[];
      if ((Array.isArray(posted) ? posted : [posted]).some(this.refuseScore)) {
        return this.reply(route, entry, { message: "new row violates row-level security policy for table \"scores\"", code: "42501" }, 403);
      }
    }

    if (method === "PATCH") {
      const patch = body();
      rows.forEach((r) => Object.assign(r, patch));
    } else if (method === "POST") {
      const posted = req.postDataJSON() as Row | Row[];
      const list = Array.isArray(posted) ? posted : [posted];
      const conflict = (url.searchParams.get("on_conflict") ?? "").split(",").filter(Boolean);
      rows = list.map((incoming) => {
        const existing = conflict.length
          ? this.db[table].find((r) => conflict.every((c) => String(r[c]) === String(incoming[c])))
          : undefined;
        if (existing) return Object.assign(existing, incoming, table === "scores" ? { updated_at: new Date().toISOString() } : {});
        const now = new Date().toISOString();
        const created = { id: `${table}-${++this.seq}`, created_at: now, ...(table === "scores" ? { updated_at: now } : {}), ...(DEFAULTS[table] ?? {}), ...incoming };
        this.db[table].push(created);
        return created;
      });
    } else if (method === "DELETE") {
      const gone = new Set(rows);
      this.db[table] = this.db[table].filter((r) => !gone.has(r));
    } else {
      const order = url.searchParams.get("order");
      if (order) {
        const keys = order.split(",").map((part) => part.split("."));
        rows = [...rows].sort((a, b) => {
          for (const [col, dir] of keys) {
            const x = a[col] as string | number | null;
            const y = b[col] as string | number | null;
            if (x === y) continue;
            if (x == null) return 1;
            if (y == null) return -1;
            return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
          }
          return 0;
        });
      }
    }

    const matched = rows.length;
    let out = rows;
    if (method === "GET") {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const asked = url.searchParams.get("limit");
      const range = req.headers()["range"]?.match(/(\d+)-(\d+)/);
      const from = range ? Number(range[1]) : offset;
      const want = range ? Number(range[2]) - Number(range[1]) + 1 : asked ? Number(asked) : Infinity;
      out = rows.slice(from, from + Math.min(want, this.maxRows));
    }
    const single = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    return this.reply(route, { ...entry, matched, returned: out.length }, single ? (out[0] ?? null) : out);
  }
}
