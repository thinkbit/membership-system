-- MEM-04-1 Join & applications: Core
-- Records the applicant's privacy-notice consent (Data Privacy Act of 2012, RA 10173) on every
-- application submitted from the public join page /o/<slug>/join:
--   consent_at              when the applicant accepted the notice. Set by the database (now()),
--                           never trusted from the request, so it cannot be back-dated.
--   privacy_notice_version  which version of the notice they accepted.
-- Public submissions (anon and signed-in visitors, policy applications_insert_public) must carry
-- both. Once saved, neither can be changed by anyone, officers and the service role included.
-- Rows created before this migration (seed data) have neither. No new tables.

alter table membership.applications
  add column consent_at timestamptz,
  add column privacy_notice_version text,
  add constraint applications_privacy_notice_version_length
    check (privacy_notice_version is null or char_length(btrim(privacy_notice_version)) between 1 and 50),
  add constraint applications_consent_pair
    check ((consent_at is null) = (privacy_notice_version is null));

comment on column membership.applications.consent_at is
  'When the applicant accepted the privacy notice (set by trigger to now() on insert; immutable).';
comment on column membership.applications.privacy_notice_version is
  'Version of the privacy notice the applicant accepted (immutable).';

-- Stamps the consent time on insert and refuses any later change to the consent record.
create or replace function membership.applications_record_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.consent_at is not null then
      new.consent_at := now();
    end if;
  elsif new.consent_at is distinct from old.consent_at
     or new.privacy_notice_version is distinct from old.privacy_notice_version then
    raise exception 'The privacy consent recorded on an application cannot be changed.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function membership.applications_record_consent() from public, anon, authenticated;

create trigger applications_record_consent
  before insert or update on membership.applications
  for each row execute function membership.applications_record_consent();

-- Public submissions must record consent. Same rules as before otherwise: status submitted, no
-- review fields, an ACTIVE level of the same org, and profile_id empty or the caller.
drop policy "applications_insert_public" on membership.applications;

create policy "applications_insert_public"
  on membership.applications for insert
  to anon, authenticated
  with check (
    status = 'submitted'
    and reviewer_id is null
    and decided_at is null
    and notes is null
    and member_id is null
    and consent_at is not null
    and privacy_notice_version is not null
    and (profile_id is null or profile_id = (select auth.uid()))
    and exists (
      select 1
      from membership.membership_levels l
      where l.org_id = applications.org_id
        and l.id = applications.level_id
        and l.active
    )
  );
