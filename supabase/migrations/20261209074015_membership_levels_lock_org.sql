-- MEM-03-3 Membership levels: Test
-- A level stays in the org it was created in. The update policy only checks that the caller
-- manages the new org_id, so someone who is owner/admin of two orgs could move a level from one
-- to the other with `update ... set org_id = ...` (members and applications point at a level with
-- (org_id, level_id), so a used level could not move, but an unused one could). The same goes for
-- changing a level's id. This trigger refuses both for every caller, the service role included.
-- No new tables.

create or replace function membership.membership_levels_lock_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.org_id is distinct from old.org_id then
    raise exception 'A membership level cannot be moved to another organization.'
      using errcode = '42501';
  end if;
  if new.id is distinct from old.id then
    raise exception 'A membership level id cannot be changed.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

comment on function membership.membership_levels_lock_identity() is
  'Trigger: a membership level never changes org_id or id (MEM-03-3).';

create trigger membership_levels_lock_identity
  before update of org_id, id on membership.membership_levels
  for each row execute function membership.membership_levels_lock_identity();

revoke all on function membership.membership_levels_lock_identity() from public, anon, authenticated;
