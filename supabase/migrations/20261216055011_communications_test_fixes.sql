-- MEM-09-3: Communications, test fixes.
--
-- 1. segment_member_ids() compared batches after trimming spaces only, while the recipient count
--    on screen (matchesSegment() in src/lib/domain/announcement.ts, String.prototype.trim) also
--    trims tabs and line breaks. A member whose batch was saved as "2010<tab>" or "2010<newline>"
--    was counted in the preview but not sent the announcement. Both now trim spaces, tabs and
--    line breaks. Test: supabase/tests/communications_security.test.sql, section 5.
--
-- Never edit this file after it is merged; add a new migration instead.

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
      nullif(btrim(coalesce(segment ->> 'batch', ''), E' \t\r\n'), '') is null
      or lower(btrim(m.batch, E' \t\r\n')) = lower(btrim(segment ->> 'batch', E' \t\r\n'))
    );
$$;

comment on function membership.segment_member_ids(uuid, jsonb) is
  'MEM-09-2 (internal). Ids of the org''s members in a segment (levels, statuses, batch trimmed of spaces, tabs and line breaks, case-insensitive). Mirrors matchesSegment().';

revoke all on function membership.segment_member_ids(uuid, jsonb) from public, anon, authenticated;
grant execute on function membership.segment_member_ids(uuid, jsonb) to service_role;
