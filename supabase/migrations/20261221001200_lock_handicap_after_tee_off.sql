-- Players enter their own handicap when they join. Once the event is underway
-- that number decides strokes in matches being played, so a player may no
-- longer change it: only the organizer can correct it from then on.
--
-- "Underway" is the same line the games lock uses: events.status has left
-- 'draft' (the first Start Round flips it to 'active').
--
-- A late joiner who adds themselves still arrives with a handicap, because
-- add_self inserts the row; this trigger only guards updates. A slot whose
-- handicap was never filled in can still be given one (see the follow-up
-- migration), so nobody is stuck playing off zero.

create or replace function public.handicap_lock_after_tee_off()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  ev_status   text;
  ev_organizer uuid;
begin
  if new.handicap is not distinct from old.handicap then
    return new;
  end if;

  -- No signed-in caller means a trusted server-side edit (SQL editor,
  -- service role), not a player.
  if auth.uid() is null then
    return new;
  end if;

  select status, organizer_id into ev_status, ev_organizer
    from public.events where id = new.event_id;

  if ev_status is null or ev_status = 'draft' or ev_organizer = auth.uid() then
    return new;
  end if;

  raise exception 'Handicaps are locked once the first round starts. Ask the organizer to change it.'
    using errcode = 'check_violation';
end;
$$;

revoke all on function public.handicap_lock_after_tee_off() from public, anon, authenticated;

create trigger handicap_lock_after_tee_off
  before update of handicap on public.event_players
  for each row execute function public.handicap_lock_after_tee_off();
