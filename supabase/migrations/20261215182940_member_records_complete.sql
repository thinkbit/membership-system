-- MEM-05-2: member records complete (editing status and dates, CSV import).
--
--   membership.update_member_membership(p_org, p_member, p_status, p_reason, p_joined_on, p_expires_on)
--     Owner, admin or treasurer: change a member's status (lifecycle rules, reason required) and
--     membership dates in one transaction. The reason lands in member_status_history through the
--     existing members_record_status trigger. Gives a member number when the new status needs one.
--
--   membership.import_members(p_org, p_rows)
--     Owner or admin: insert up to 1,000 already-validated CSV rows. Each row is its own
--     sub-transaction, so one bad row never stops the others. An email that already exists in the
--     org (any case) is reported as a duplicate and skipped. Member numbers come from the org
--     counter, like approved applications.
--
-- No new tables: members, member_status_history and their RLS are unchanged. Both functions are
-- SECURITY DEFINER with their own role check (platform admins are read-only and are refused), and
-- touch only the columns their callers may change.

-- ---------------------------------------------------------------------------------------------
-- 1. Status and dates
-- ---------------------------------------------------------------------------------------------
create or replace function membership.update_member_membership(
  p_org uuid,
  p_member uuid,
  p_status text,
  p_reason text,
  p_joined_on date,
  p_expires_on date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member membership.members%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_member_no text;
begin
  if (select auth.uid()) is null
     or not membership.has_org_role(p_org, array['owner', 'admin', 'treasurer']) then
    raise exception 'not allowed to change members of this organization' using errcode = '42501';
  end if;

  if p_status is null
     or p_status not in ('applied', 'pending_payment', 'active', 'grace', 'lapsed', 'suspended', 'rejected', 'archived') then
    raise exception 'unknown member status' using errcode = '22023', hint = 'bad_status';
  end if;

  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'the reason is too long (at most 500 characters)' using errcode = '22001', hint = 'reason_too_long';
  end if;

  select m.* into v_member
  from membership.members m
  where m.org_id = p_org and m.id = p_member
  for update;

  if not found then
    raise exception 'member not found in this organization' using errcode = 'P0002', hint = 'member_not_found';
  end if;

  if p_status <> v_member.status then
    if not membership.is_valid_status_transition(v_member.status, p_status) then
      raise exception 'invalid member status transition % -> %', v_member.status, p_status
        using errcode = '23514', hint = 'invalid_transition';
    end if;
    if v_reason is null then
      raise exception 'a reason is required to change the status' using errcode = '22023', hint = 'reason_required';
    end if;
    -- members_member_no_required: every status after pending_payment needs a member number.
    if v_member.member_no is null and p_status not in ('applied', 'pending_payment', 'rejected') then
      select membership.member_no_prefix(o.name) || '-'
             || lpad(membership.allocate_number(p_org, 'member_no')::text, 5, '0')
        into v_member_no
      from membership.organizations o where o.id = p_org;
    end if;
  end if;

  if p_joined_on is not null and p_expires_on is not null and p_expires_on < p_joined_on then
    raise exception 'the expiry date is before the join date' using errcode = '23514', hint = 'dates_order';
  end if;

  perform set_config('membership.status_reason', coalesce(v_reason, ''), true);
  update membership.members m
    set status = p_status,
        joined_on = p_joined_on,
        expires_on = p_expires_on,
        member_no = coalesce(m.member_no, v_member_no)
    where m.org_id = p_org and m.id = p_member;
  perform set_config('membership.status_reason', '', true);

  return jsonb_build_object(
    'member_id', v_member.id,
    'status_before', v_member.status,
    'status', p_status,
    'member_no', coalesce(v_member.member_no, v_member_no)
  );
end;
$$;

comment on function membership.update_member_membership(uuid, uuid, text, text, date, date) is
  'MEM-05-2. Owner/admin/treasurer: set a member''s status (lifecycle rules; reason required when it changes) and joined/expiry dates. Returns {member_id, status_before, status, member_no}.';

revoke all on function membership.update_member_membership(uuid, uuid, text, text, date, date) from public, anon;
grant execute on function membership.update_member_membership(uuid, uuid, text, text, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. CSV import
-- ---------------------------------------------------------------------------------------------
-- p_rows: [{ "row": 2, "full_name": "...", "email": "...", "level_id": "<uuid>", "batch": "...",
--            "status": "active", "joined_on": "2026-01-15", "expires_on": "2026-12-31" }, ...]
-- Returns: [{ "row": 2, "result": "imported", "member_id": "...", "member_no": "SAA-00042" },
--           { "row": 3, "result": "duplicate" },
--           { "row": 4, "result": "error", "message": "..." }, ...]
create or replace function membership.import_members(p_org uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_results jsonb := '[]'::jsonb;
  v_prefix text;
  v_status text;
  v_email text;
  v_member_id uuid;
  v_member_no text;
  v_constraint text;
begin
  if (select auth.uid()) is null or not membership.has_org_role(p_org, array['owner', 'admin']) then
    raise exception 'not allowed to import members into this organization' using errcode = '42501';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'at most 1000 rows per import' using errcode = '54000', hint = 'too_many_rows';
  end if;

  select membership.member_no_prefix(o.name) into v_prefix
  from membership.organizations o where o.id = p_org;

  perform set_config('membership.status_reason', 'Imported from CSV', true);

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_status := coalesce(nullif(btrim(v_row ->> 'status'), ''), 'active');
    v_email := btrim(coalesce(v_row ->> 'email', ''));
    begin
      if v_status not in ('active', 'grace', 'lapsed', 'suspended', 'archived') then
        raise exception 'status cannot be imported' using errcode = '22023', hint = 'bad_status';
      end if;

      if exists (
        select 1 from membership.members m
        where m.org_id = p_org and lower(m.email) = lower(v_email)
      ) then
        v_results := v_results || jsonb_build_array(jsonb_build_object('row', v_row -> 'row', 'result', 'duplicate'));
        continue;
      end if;

      v_member_no := v_prefix || '-' || lpad(membership.allocate_number(p_org, 'member_no')::text, 5, '0');

      insert into membership.members (
        org_id, email, full_name, member_no, level_id, status, joined_on, expires_on, batch
      ) values (
        p_org,
        v_email,
        btrim(coalesce(v_row ->> 'full_name', '')),
        v_member_no,
        (v_row ->> 'level_id')::uuid,
        v_status,
        nullif(v_row ->> 'joined_on', '')::date,
        nullif(v_row ->> 'expires_on', '')::date,
        nullif(btrim(coalesce(v_row ->> 'batch', '')), '')
      )
      returning id into v_member_id;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'row', v_row -> 'row', 'result', 'imported', 'member_id', v_member_id, 'member_no', v_member_no
      ));
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'members_org_email_key' then
          v_results := v_results || jsonb_build_array(jsonb_build_object('row', v_row -> 'row', 'result', 'duplicate'));
        else
          v_results := v_results || jsonb_build_array(jsonb_build_object(
            'row', v_row -> 'row', 'result', 'error', 'message', 'it could not get a free member number'
          ));
        end if;
      when others then
        get stacked diagnostics v_constraint = constraint_name;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'row', v_row -> 'row',
          'result', 'error',
          'message', case
            when sqlstate in ('ML001', 'ML002') then sqlerrm
            when sqlstate = '23503' then 'the level was not found in this organization'
            when sqlstate in ('22007', '22008') then 'a date is not valid'
            when sqlstate = '22P02' then 'a value is not valid'
            when v_constraint = 'members_email_format' then 'email is not a valid email address'
            when v_constraint = 'members_full_name_length' then 'name must be 1 to 200 characters'
            when v_constraint = 'members_dates_order' then 'the expiry date is before the join date'
            when sqlstate = '23514' then 'a value is not valid'
            when sqlstate = '22023' then 'the status cannot be imported'
            else 'it could not be saved'
          end
        ));
    end;
  end loop;

  perform set_config('membership.status_reason', '', true);
  return v_results;
end;
$$;

comment on function membership.import_members(uuid, jsonb) is
  'MEM-05-2. Owner/admin: insert up to 1000 validated CSV rows as members (new member numbers; existing emails reported as duplicates). Returns one result per row.';

revoke all on function membership.import_members(uuid, jsonb) from public, anon;
grant execute on function membership.import_members(uuid, jsonb) to authenticated, service_role;
