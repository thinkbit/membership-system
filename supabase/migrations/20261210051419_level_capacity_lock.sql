-- MEM-04-3 fix: parallel joins on an auto-approve level deadlocked.
--
-- members_check_level_capacity() locked the level row FOR UPDATE. A public join inserts the
-- application first; its foreign key check takes FOR KEY SHARE on the same level row and keeps it
-- until the end of the transaction. The auto-approve trigger then inserts the member, and the
-- capacity check asked for FOR UPDATE, which conflicts with the KEY SHARE locks of every other
-- join running at that moment: two parallel joins waited on each other (40P01) and all but one
-- fell back to the review queue ("Automatic approval failed (error 40P01)").
--
-- FOR NO KEY UPDATE still lets only one capacity check (and one level edit) run at a time per
-- level, so "level is full" stays exact, but it does not conflict with foreign key checks.
-- Checked by supabase/tests/applications_concurrency.test.sql (10 parallel joins).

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
  for no key update;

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
