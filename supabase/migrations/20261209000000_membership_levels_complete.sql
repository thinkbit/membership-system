-- MEM-03-2 Membership levels: Complete
--   1. Seat limit: a level's max_members caps the members who hold a seat on it. Enforced by a
--      trigger on members, so any approval path (app, RPC, import) is refused with a message
--      naming the limit (SQLSTATE ML001).
--   2. Archive instead of delete: `active = false` means archived. No new member may be put on an
--      archived level (SQLSTATE ML002); existing members keep it. Officers can no longer delete
--      levels (the delete policy is dropped); deleting an org still cascades.
--   3. Level order: set_level_order(org, level_ids[]) rewrites sort_order in one statement.
-- No new tables.

-- ---------------------------------------------------------------------------------------------
-- 1 + 2. Seat limit and archived levels
-- ---------------------------------------------------------------------------------------------

-- Statuses that hold a seat on a level. Mirror of LEVEL_SEAT_STATUSES in
-- src/lib/domain/membership-level.ts (keep both in sync). `applied` is not counted (not approved
-- yet); `lapsed`, `rejected` and `archived` free the seat.
create or replace function membership.is_level_seat_status(status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select status in ('pending_payment', 'active', 'grace', 'suspended');
$$;

comment on function membership.is_level_seat_status(text) is
  'True for member statuses that take a seat on their level (counted against membership_levels.max_members).';

-- SECURITY DEFINER so the count sees every member of the level whatever the caller's RLS, and so
-- the level row can be locked (serializes concurrent approvals for the same level).
create or replace function membership.members_check_level_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_level record;
  v_taken integer;
  v_level_changed boolean := tg_op = 'INSERT' or new.level_id is distinct from old.level_id;
begin
  if not v_level_changed
     and (not membership.is_level_seat_status(new.status)
          or membership.is_level_seat_status(old.status)) then
    return new;
  end if;

  select l.name, l.active, l.max_members
  into v_level
  from membership.membership_levels l
  where l.org_id = new.org_id and l.id = new.level_id
  for update;

  if not found then
    -- The composite foreign key reports the missing level.
    return new;
  end if;

  if v_level_changed and not v_level.active then
    raise exception 'The level "%" is archived. Choose another level.', v_level.name
      using errcode = 'ML002';
  end if;

  if v_level.max_members is null or not membership.is_level_seat_status(new.status) then
    return new;
  end if;

  select count(*)
  into v_taken
  from membership.members m
  where m.org_id = new.org_id
    and m.level_id = new.level_id
    and m.id <> new.id
    and membership.is_level_seat_status(m.status);

  if v_taken >= v_level.max_members then
    raise exception 'The level "%" is full: it allows at most % member%.',
      v_level.name, v_level.max_members, case when v_level.max_members = 1 then '' else 's' end
      using errcode = 'ML001',
            hint = 'Raise the level''s maximum or choose another level.';
  end if;

  return new;
end;
$$;

create trigger members_check_level_capacity
  before insert or update of status, level_id on membership.members
  for each row execute function membership.members_check_level_capacity();

revoke all on function membership.members_check_level_capacity() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Archive instead of delete
-- ---------------------------------------------------------------------------------------------
drop policy if exists "membership_levels_delete_managers" on membership.membership_levels;

comment on column membership.membership_levels.active is
  'false = archived: hidden from the join page and level pickers, kept for existing members. Levels are never deleted.';

-- Case-insensitive duplicate names ("Regular" vs "regular") are refused too.
alter table membership.membership_levels drop constraint membership_levels_org_name_key;
create unique index membership_levels_org_name_key
  on membership.membership_levels (org_id, lower(btrim(name)));

-- ---------------------------------------------------------------------------------------------
-- 3. Level order
-- ---------------------------------------------------------------------------------------------
-- level_ids must list every level of the org (archived ones included) exactly once; position 1
-- gets sort_order 1. SECURITY INVOKER: the update policy (owner/admin) still applies.
create or replace function membership.set_level_order(org uuid, level_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expected integer;
begin
  if not membership.has_org_role(org, array['owner', 'admin']) then
    raise exception 'only org owners and admins can reorder levels' using errcode = '42501';
  end if;

  select count(*) into v_expected from membership.membership_levels l where l.org_id = org;

  -- Same size, no repeats, and every id belongs to this org.
  if level_ids is null
     or cardinality(level_ids) <> v_expected
     or (select count(distinct x) from unnest(level_ids) as x) <> v_expected
     or (select count(*) from membership.membership_levels l where l.org_id = org and l.id = any (level_ids))
        <> v_expected then
    raise exception 'level_ids must list every level of the organization once' using errcode = '22023';
  end if;

  update membership.membership_levels l
  set sort_order = o.position::integer
  from unnest(level_ids) with ordinality as o(id, position)
  where l.org_id = org
    and l.id = o.id
    and l.sort_order is distinct from o.position::integer;
end;
$$;

comment on function membership.set_level_order(uuid, uuid[]) is
  'Sets the display order of an org''s levels (owner/admin). level_ids lists every level once, first to last.';

revoke all on function membership.set_level_order(uuid, uuid[]) from public, anon;
grant execute on function membership.set_level_order(uuid, uuid[]) to authenticated, service_role;
