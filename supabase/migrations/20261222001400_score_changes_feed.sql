-- ===========================================================================
-- Change-only refresh for the live event screen (Phase 4)
--
-- 1. scores.updated_at was set on insert only (a column default), so an
--    edited score kept its first timestamp. A trigger now stamps every insert
--    and update with the server's clock; a client cannot set it.
--
-- 2. event_changes(event, since) returns everything the event screen draws
--    in one response: the event, teams, roster, rounds, games and round
--    enrolments whole (they are small), and scores changed after `since`
--    (all of them when `since` is null). `server_time` is the value to pass
--    as `since` next time.
--
--    SECURITY INVOKER: every table is read as the caller, so the existing
--    row-level security policies decide what comes back, exactly as they do
--    for direct table reads. An event the caller may not read returns null.
--    The roster lists its columns one by one because rejoin_pin is hidden by
--    a column grant (migration …000700).
--
-- Additive: no existing column, policy or row is changed.
-- Rollback:
--   drop function public.event_changes(uuid, timestamptz);
--   drop trigger scores_touch on public.scores;
--   drop function public.touch_score();
--   drop index public.scores_round_updated_idx;
-- ===========================================================================

create or replace function public.touch_score()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists scores_touch on public.scores;
create trigger scores_touch
  before insert or update on public.scores
  for each row execute function public.touch_score();

create index if not exists scores_round_updated_idx on public.scores (round_id, updated_at);

create or replace function public.event_changes(p_event_id uuid, p_since timestamptz default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'server_time', now(),
    'event', to_jsonb(e),
    'teams', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.ordinal)
      from public.teams t where t.event_id = e.id), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'event_id', p.event_id, 'name', p.name, 'handicap', p.handicap,
        'team_id', p.team_id, 'claimed_by', p.claimed_by, 'status', p.status,
        'created_at', p.created_at) order by p.created_at)
      from public.event_players p where p.event_id = e.id), '[]'::jsonb),
    'rounds', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.round_date asc nulls last, r.created_at asc)
      from public.rounds r where r.event_id = e.id), '[]'::jsonb),
    'games', coalesce((
      select jsonb_agg(to_jsonb(g) order by g.created_at)
      from public.games g where g.event_id = e.id), '[]'::jsonb),
    'round_players', coalesce((
      select jsonb_agg(to_jsonb(rp))
      from public.round_players rp
      where rp.round_id in (select r.id from public.rounds r where r.event_id = e.id)), '[]'::jsonb),
    'scores', coalesce((
      select jsonb_agg(to_jsonb(s))
      from public.scores s
      where s.round_id in (select r.id from public.rounds r where r.event_id = e.id)
        and (p_since is null or s.updated_at > p_since)), '[]'::jsonb)
  )
  from public.events e
  where e.id = p_event_id;
$$;

revoke execute on function public.event_changes(uuid, timestamptz) from public;
grant execute on function public.event_changes(uuid, timestamptz) to authenticated;
