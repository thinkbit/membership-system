-- MEM-08-2: public member verification (/o/<slug>/verify/<member_no>, the QR code on the card).
--
-- No new tables. Anonymous visitors cannot read membership.members (and never may), so the
-- verify page calls this narrow SECURITY DEFINER function instead. It returns at most one row
-- with exactly three values: the member's name, their level name and 'active' or 'lapsed'.
-- Never email, phone, expiry dates, member ids or payment data.
--
-- Which members can be verified:
--   active, grace          -> 'active'  (in good standing, see isInGoodStanding())
--   lapsed, suspended      -> 'lapsed'  (not in good standing)
--   applied, pending_payment, rejected, archived -> no row ("No member found"):
--     not (or no longer) a member with a card.
-- The member number is matched ignoring case and surrounding spaces, within the org of the slug
-- only, so a number from another org is never found.

create or replace function membership.verify_member(org_slug text, member_number text)
returns table (full_name text, level_name text, standing text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.full_name,
    l.name,
    case when m.status in ('active', 'grace') then 'active' else 'lapsed' end
  from membership.organizations o
  join membership.members m on m.org_id = o.id
  join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
  where o.slug = lower(btrim(org_slug))
    and char_length(btrim(member_number)) between 1 and 64
    and upper(m.member_no) = upper(btrim(member_number))
    and m.status in ('active', 'grace', 'lapsed', 'suspended')
  limit 1;
$$;

comment on function membership.verify_member(text, text) is
  'MEM-08 public verify page: name, level name and active|lapsed for a member number in an org. No other member data.';

revoke all on function membership.verify_member(text, text) from public;
grant execute on function membership.verify_member(text, text) to anon, authenticated, service_role;
