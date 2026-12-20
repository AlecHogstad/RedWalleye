-- Lock games + house rules once the event is underway (O-100 spec §6,
-- acceptance criterion 7: "edits allowed in draft, blocked once a round
-- starts"). The dashboard already hides the controls; this makes the lock a
-- database fact rather than a client courtesy.
--
-- `games` holds each round's format row and the event-wide house-rules row.
-- Once events.status leaves 'draft' (the first Start Round flips it to
-- 'active'), INSERT / UPDATE / DELETE on an event's games rows are refused.
--
-- Deletes that arrive by cascade stay allowed: when the event itself, or the
-- row's round, is being deleted, that parent is already gone by the time this
-- trigger runs, so there is nothing left to protect.

create or replace function public.games_lock_after_tee_off()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  ev_id     uuid := coalesce(new.event_id, old.event_id);
  ev_status text;
begin
  select status into ev_status from public.events where id = ev_id;

  if ev_status is null or ev_status = 'draft' then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE'
     and old.round_id is not null
     and not exists (select 1 from public.rounds where id = old.round_id) then
    return old; -- cascading from a deleted round
  end if;

  raise exception 'Games and house rules are locked once the first round starts.'
    using errcode = 'check_violation';
end;
$$;

revoke all on function public.games_lock_after_tee_off() from public, anon, authenticated;

create trigger games_lock_after_tee_off
  before insert or update or delete on public.games
  for each row execute function public.games_lock_after_tee_off();
