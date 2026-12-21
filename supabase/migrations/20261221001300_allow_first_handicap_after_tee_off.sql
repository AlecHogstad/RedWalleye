-- Follow-up to lock_handicap_after_tee_off: a player who joins after play has
-- started, on a slot the organizer never gave a handicap, could not enter one
-- and played off zero. Filling in a MISSING handicap is now allowed at any
-- time; changing an existing one after tee-off is still organizer-only.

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

  -- First entry of a handicap that was never set.
  if old.handicap is null then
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
