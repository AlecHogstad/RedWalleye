-- event_changes is for signed-in users only. Supabase grants execute on new
-- public functions to the anon role by default, which the "revoke from
-- public" in migration …001400 does not undo. A signed-out caller got null
-- (row-level security hides every event from it), so nothing leaked; this
-- just closes the door.
-- Rollback: grant execute on function public.event_changes(uuid, timestamptz) to anon;
revoke execute on function public.event_changes(uuid, timestamptz) from anon;
