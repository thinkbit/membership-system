-- MEM-09-2: Communications, complete: announcements to a segment of members, with a recipient
-- count before sending, one queued outbox row per recipient and a sent log.
--
-- 1. Segments (announcements.segment, jsonb):
--      {"level_ids": ["<uuid>", ...], "statuses": ["active", ...], "batch": "2010"}
--    Each part is optional. No level ids = every level; no statuses = every status except
--    rejected and archived ("current members"); no batch = every batch (batch is compared
--    trimmed and case-insensitively). Mirrored in TypeScript: matchesSegment() in
--    src/lib/domain/announcement.ts (keep both in sync).
--      announcement_segment_statuses(segment) -> text[]       the statuses a segment includes
--      segment_member_ids(org, segment)       -> setof uuid  members in the segment (internal)
--      assert_segment_levels(org, segment)                    22023 when a level id is not the org's
-- 2. announcements: recipient_count, sent_by; subject/body limits and only known merge fields
--    (NOT VALID: checked for new and changed rows). Clients may only write subject, body and
--    segment (column grants); a sent announcement can no longer be changed (trigger) or deleted
--    (policy), and sent_at is set only by send_announcement().
-- 3. announcement_recipients: one row per member an announcement was sent to, with the subject
--    and text as that member reads them and the outbox row. Unique (announcement_id, member_id).
--    Owners/admins and platform admins read all of the org; a member reads their own rows.
--    Nobody writes directly.
-- 4. Members now see a sent announcement only when they were one of its recipients (drafts never).
-- 5. send_announcement(announcement) -> integer: owner/admin of the org. Locks the announcement;
--    refuses one already sent (55000, so a double submit queues nothing twice), a level from
--    another org (22023) and an empty segment (22023 'no recipients'). Writes, per member in the
--    segment, the rendered email to the outbox (template 'announcement', status queued, address
--    from the member row) and a recipient row, then records sent_at, sent_by and recipient_count.
--    Audit: announcement.send. Returns the number of recipients.
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. Segments
-- =============================================================================================
create or replace function membership.announcement_segment_statuses(segment jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(
      array(
        select s from jsonb_array_elements_text(
          case when jsonb_typeof(segment -> 'statuses') = 'array' then segment -> 'statuses' else '[]'::jsonb end
        ) s
      ),
      array[]::text[]
    ),
    array['applied', 'pending_payment', 'active', 'grace', 'lapsed', 'suspended']::text[]
  );
$$;

comment on function membership.announcement_segment_statuses(jsonb) is
  'MEM-09-2. Statuses a segment includes: its "statuses", or every status except rejected and archived when empty. Mirrors segmentStatuses().';

create or replace function membership.segment_member_ids(org uuid, segment jsonb)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
  from membership.members m
  where m.org_id = segment_member_ids.org
    and m.status = any (membership.announcement_segment_statuses(segment))
    and (
      coalesce(jsonb_array_length(case when jsonb_typeof(segment -> 'level_ids') = 'array' then segment -> 'level_ids' end), 0) = 0
      or m.level_id::text in (
        select jsonb_array_elements_text(
          case when jsonb_typeof(segment -> 'level_ids') = 'array' then segment -> 'level_ids' else '[]'::jsonb end
        )
      )
    )
    and (
      nullif(btrim(coalesce(segment ->> 'batch', '')), '') is null
      or lower(btrim(m.batch)) = lower(btrim(segment ->> 'batch'))
    );
$$;

comment on function membership.segment_member_ids(uuid, jsonb) is
  'MEM-09-2 (internal). Ids of the org''s members in a segment (levels, statuses, batch). Mirrors matchesSegment().';

create or replace function membership.assert_segment_levels(org uuid, segment jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if segment ? 'level_ids' and jsonb_typeof(segment -> 'level_ids') <> 'array' then
    raise exception 'level_ids must be an array' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements_text(coalesce(segment -> 'level_ids', '[]'::jsonb)) as l (id)
    where not exists (
      select 1 from membership.membership_levels ml
      where ml.org_id = assert_segment_levels.org and ml.id::text = l.id
    )
  ) then
    raise exception 'segment has a level that is not in this organization' using errcode = '22023';
  end if;
  if segment ? 'statuses' and (
    jsonb_typeof(segment -> 'statuses') <> 'array'
    or exists (
      select 1 from jsonb_array_elements(segment -> 'statuses') s
      where jsonb_typeof(s) <> 'string'
        or s #>> '{}' not in ('applied', 'pending_payment', 'active', 'grace', 'lapsed', 'suspended', 'rejected', 'archived')
    )
  ) then
    raise exception 'segment has an unknown status' using errcode = '22023';
  end if;
end;
$$;

comment on function membership.assert_segment_levels(uuid, jsonb) is
  'MEM-09-2 (internal). Raises 22023 when a segment names a level of another org, or an unknown status.';

-- =============================================================================================
-- 2. announcements
-- =============================================================================================
alter table membership.announcements
  add column recipient_count integer,
  add column sent_by uuid references membership.profiles (id) on delete set null;

alter table membership.announcements
  add constraint announcements_org_id_id_key unique (org_id, id),
  add constraint announcements_body_length check (char_length(btrim(body)) between 1 and 10000) not valid,
  add constraint announcements_subject_one_line check (subject !~ '[\r\n]') not valid,
  add constraint announcements_known_fields check (
    cardinality(membership.email_template_unknown_fields(subject)) = 0
    and cardinality(membership.email_template_unknown_fields(body)) = 0
  ) not valid;

create index announcements_org_sent_idx on membership.announcements (org_id, sent_at desc) where sent_at is not null;

-- Clients write only the content of a draft. sent_at, recipient_count and sent_by come from
-- send_announcement(); org_id never changes after insert.
revoke insert, update on membership.announcements from authenticated;
grant insert (id, org_id, subject, body, segment, created_by) on membership.announcements to authenticated;
grant update (subject, body, segment) on membership.announcements to authenticated;

create or replace function membership.announcements_guard_sent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- created_by / sent_by may still be cleared when a profile is deleted (on delete set null).
  if old.sent_at is not null and (
    (new.org_id, new.subject, new.body, new.segment, new.sent_at, new.recipient_count)
    is distinct from (old.org_id, old.subject, old.body, old.segment, old.sent_at, old.recipient_count)
  ) then
    raise exception 'a sent announcement cannot be changed' using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger announcements_guard_sent
  before update on membership.announcements
  for each row execute function membership.announcements_guard_sent();

-- Drafts can be deleted; sent announcements stay in the sent log (deleting the org still cascades).
drop policy if exists "announcements_delete_managers" on membership.announcements;
create policy "announcements_delete_drafts_managers"
  on membership.announcements for delete
  to authenticated
  using (sent_at is null and membership.has_org_role(org_id, array['owner', 'admin']));

-- =============================================================================================
-- 3. announcement_recipients
-- =============================================================================================
create table membership.announcement_recipients (
  org_id uuid not null references membership.organizations (id) on delete cascade,
  announcement_id uuid not null,
  member_id uuid not null,
  outbox_id uuid,
  subject text not null,
  text text not null,
  created_at timestamptz not null default now(),
  constraint announcement_recipients_pkey primary key (announcement_id, member_id),
  constraint announcement_recipients_announcement_fk foreign key (org_id, announcement_id)
    references membership.announcements (org_id, id) on delete cascade,
  constraint announcement_recipients_member_fk foreign key (org_id, member_id)
    references membership.members (org_id, id) on delete cascade,
  constraint announcement_recipients_outbox_fk foreign key (org_id, outbox_id)
    references membership.outbox (org_id, id) on delete set null (outbox_id)
);

create index announcement_recipients_org_idx on membership.announcement_recipients (org_id, announcement_id);
create index announcement_recipients_member_idx on membership.announcement_recipients (member_id, created_at desc);

comment on table membership.announcement_recipients is
  'MEM-09-2. One row per member an announcement was sent to, with the subject and text they read. Written only by send_announcement().';

alter table membership.announcement_recipients enable row level security;

create policy "announcement_recipients_select"
  on membership.announcement_recipients for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin'])
    or membership.is_my_member(member_id)
    or (select membership.is_admin())
  );

revoke all on membership.announcement_recipients from anon;
revoke insert, update, delete, truncate on membership.announcement_recipients from authenticated;

-- =============================================================================================
-- 4. Members see only announcements sent to them
-- =============================================================================================
create or replace function membership.is_announcement_recipient(announcement uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.announcement_recipients r
    join membership.members m on m.org_id = r.org_id and m.id = r.member_id
    where r.announcement_id = is_announcement_recipient.announcement
      and m.profile_id = (select auth.uid())
  );
$$;

drop policy if exists "announcements_select_managers_or_sent_to_members" on membership.announcements;

create policy "announcements_select_managers_or_recipients"
  on membership.announcements for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin'])
    or (sent_at is not null and membership.is_announcement_recipient(id))
    or (select membership.is_admin())
  );

-- =============================================================================================
-- 5. Send
-- =============================================================================================
create or replace function membership.send_announcement(p_announcement uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ann membership.announcements%rowtype;
  v_member record;
  v_values jsonb;
  v_subject text;
  v_text text;
  v_outbox_id uuid;
  v_count integer := 0;
begin
  -- The lock makes a second, simultaneous send wait, then see sent_at and stop.
  select * into v_ann from membership.announcements a where a.id = p_announcement for update;
  if not found or not membership.has_org_role(v_ann.org_id, array['owner', 'admin']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_ann.sent_at is not null then
    raise exception 'announcement already sent' using errcode = '55000';
  end if;
  perform membership.assert_segment_levels(v_ann.org_id, v_ann.segment);

  for v_member in
    select m.id, m.email
    from membership.members m
    where m.org_id = v_ann.org_id
      and m.id in (select membership.segment_member_ids(v_ann.org_id, v_ann.segment))
    order by m.full_name, m.id
  loop
    v_values := membership.member_merge_values(v_ann.org_id, v_member.id);
    v_subject := membership.render_merge_fields(v_ann.subject, v_values);
    v_text := membership.render_merge_fields(v_ann.body, v_values);

    insert into membership.outbox (org_id, to_email, template, payload)
    values (v_ann.org_id, v_member.email, 'announcement', jsonb_build_object(
      'announcement_id', v_ann.id,
      'member_id', v_member.id,
      'subject', v_subject,
      'text', v_text
    ))
    returning id into v_outbox_id;

    insert into membership.announcement_recipients (org_id, announcement_id, member_id, outbox_id, subject, text)
    values (v_ann.org_id, v_ann.id, v_member.id, v_outbox_id, v_subject, v_text);
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    -- Nothing was written (the loop did not run); the draft stays a draft.
    raise exception 'no recipients' using errcode = '22023', hint = 'no_recipients';
  end if;

  update membership.announcements a
  set sent_at = now(), sent_by = (select auth.uid()), recipient_count = v_count
  where a.id = v_ann.id;

  perform membership.log_audit(
    v_ann.org_id, 'announcement.send', 'announcements', v_ann.id, null,
    jsonb_build_object('recipient_count', v_count, 'segment', v_ann.segment)
  );
  return v_count;
end;
$$;

comment on function membership.send_announcement(uuid) is
  'MEM-09-2. Owner/admin: sends a draft announcement to its segment: one queued outbox row and one announcement_recipients row per member, then sent_at/recipient_count. 55000 when already sent, 22023 for a foreign level or no recipients, 42501 otherwise.';

-- =============================================================================================
-- Grants
-- =============================================================================================
revoke all on function membership.announcement_segment_statuses(jsonb) from public, anon;
revoke all on function membership.segment_member_ids(uuid, jsonb) from public, anon, authenticated;
revoke all on function membership.assert_segment_levels(uuid, jsonb) from public, anon, authenticated;
revoke all on function membership.announcements_guard_sent() from public, anon, authenticated;
revoke all on function membership.is_announcement_recipient(uuid) from public, anon;
revoke all on function membership.send_announcement(uuid) from public, anon;
grant execute on function membership.announcement_segment_statuses(jsonb) to authenticated, service_role;
grant execute on function membership.segment_member_ids(uuid, jsonb) to service_role;
grant execute on function membership.assert_segment_levels(uuid, jsonb) to service_role;
grant execute on function membership.is_announcement_recipient(uuid) to authenticated, service_role;
grant execute on function membership.send_announcement(uuid) to authenticated, service_role;
