-- MEM-08-3: rate limit for the public member verify page (/o/<slug>/verify/<member_no>).
--
-- Member numbers are sequential (SAA-00001, SAA-00002, ...), so without a limit anyone could
-- walk through every number and list an org's members. membership.verify_member() now takes a
-- client key and allows at most 30 lookups per key per 10-minute window; the next lookup in that
-- window fails with error VR001 and the page says "Too many checks".
--
--   client_key  hex SHA-256 of the visitor's IP address, computed by the verify page on the
--               server (src/lib/verify-rate-limit.ts). Raw IP addresses are never stored.
--
-- New table (platform level, not org-scoped: the limit is per visitor across all orgs):
--   membership.verify_rate_limits   one counter row per client key per window. RLS is on and
--                                   there are no policies, and no API role has table grants:
--                                   only verify_member() (SECURITY DEFINER) reads and writes
--                                   it. Rows older than an hour are deleted on every lookup.
--
-- The two-argument verify_member(org_slug, member_number) from MEM-08-2 is dropped, so the
-- limit cannot be skipped by calling the old signature.
--
-- Known gap (bug issue #78, MEM-B03): the anon key is public, so a caller who skips the
-- page and calls the RPC directly can send a fresh client key every time. Closing that needs a
-- server-only credential for the lookup.

create table membership.verify_rate_limits (
  key_hash text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  constraint verify_rate_limits_pkey primary key (key_hash, window_start),
  constraint verify_rate_limits_key_hash_format check (key_hash ~ '^[0-9a-f]{64}$'),
  constraint verify_rate_limits_hits_positive check (hits > 0)
);

create index verify_rate_limits_window_start_idx on membership.verify_rate_limits (window_start);

alter table membership.verify_rate_limits enable row level security;
-- No policies on purpose: nobody reads or writes this table through the API.
revoke all on table membership.verify_rate_limits from public, anon, authenticated;

comment on table membership.verify_rate_limits is
  'MEM-08-3: lookups per visitor (SHA-256 of the IP) per 10-minute window for verify_member(). Written only by verify_member(); no API access.';

drop function if exists membership.verify_member(text, text);

create or replace function membership.verify_member(org_slug text, member_number text, client_key text)
returns table (full_name text, level_name text, standing text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit constant integer := 30;
  v_window constant interval := interval '10 minutes';
  v_window_start timestamptz := date_bin(v_window, now(), timestamptz '2000-01-01 00:00:00+00');
  v_hits integer;
begin
  if client_key is null or client_key !~ '^[0-9a-f]{64}$' then
    raise exception 'client_key must be a lowercase hex SHA-256 digest' using errcode = '22023';
  end if;

  delete from membership.verify_rate_limits r where r.window_start < now() - interval '1 hour';

  insert into membership.verify_rate_limits as r (key_hash, window_start, hits)
  values (client_key, v_window_start, 1)
  on conflict (key_hash, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  if v_hits > v_limit then
    raise exception 'Too many member checks from this network. Try again in a few minutes.'
      using errcode = 'VR001';
  end if;

  return query
  select m.full_name, l.name,
    case when m.status in ('active', 'grace') then 'active' else 'lapsed' end
  from membership.organizations o
  join membership.members m on m.org_id = o.id
  join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
  where o.slug = lower(btrim(org_slug))
    and char_length(btrim(member_number)) between 1 and 64
    and upper(m.member_no) = upper(btrim(member_number))
    and m.status in ('active', 'grace', 'lapsed', 'suspended')
  limit 1;
end;
$$;

revoke all on function membership.verify_member(text, text, text) from public;
grant execute on function membership.verify_member(text, text, text) to anon, authenticated, service_role;

comment on function membership.verify_member(text, text, text) is
  'Public verify page: name, level and active/lapsed for a member number within the org of the slug. At most 30 lookups per client_key (SHA-256 of the visitor IP) per 10 minutes, then VR001.';
