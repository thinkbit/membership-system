-- MEM-08-1: member portal core (dashboard + profile editing with photo upload).
--
-- No new tables. The dashboard reads the member's own rows through the existing RLS:
--   members   members_select_officers_or_own   (profile_id = auth.uid())
--   invoices  invoices_select_officers_or_own  (is_my_member(member_id))
--   profiles  profiles_select_own_or_related / profiles_update_own (id = auth.uid())
--   storage   member-photos policies           (<org_id>/<member_id>/<file>, is_my_member_in_org)
--
-- profiles_update_own lets a user update *any* column of their own profile row, including email
-- (which org_invites compares with) and photo_path (which could point at another member's photo).
-- RLS cannot limit columns, so this migration adds a guard trigger for API users
-- (anon/authenticated). SECURITY DEFINER functions, the service role and migrations are not
-- restricted, the same way members_guard_update works.
--   * id, email and created_at cannot be changed by the user;
--   * photo_path must be null or a path in bucket member-photos that belongs to the caller:
--     exactly "<org_id>/<member_id>/<file>", where the member row is the caller's own row in
--     that org (is_my_member_in_org) and <file> is a plain file name.
--   * display_name is stored trimmed; an empty or blank name is stored as null.

create or replace function membership.profiles_guard_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parts text[];
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and (new.id, new.email, new.created_at) is distinct from (old.id, old.email, old.created_at) then
    raise exception 'you can only change your display name, phone and photo' using errcode = '42501';
  end if;

  new.display_name := nullif(btrim(new.display_name), '');

  if new.photo_path is not null
     and (tg_op = 'INSERT' or new.photo_path is distinct from old.photo_path) then
    v_parts := string_to_array(new.photo_path, '/');
    if array_length(v_parts, 1) is distinct from 3
       or v_parts[3] !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
       or not membership.is_my_member_in_org(membership.try_uuid(v_parts[1]), membership.try_uuid(v_parts[2])) then
      raise exception 'photo must be uploaded to your own member folder' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

comment on function membership.profiles_guard_write() is
  'MEM-08: API users may change only display_name, phone and photo_path of their profile; photo_path must be <org_id>/<own member_id>/<file> in member-photos.';

revoke all on function membership.profiles_guard_write() from public, anon, authenticated;

drop trigger if exists profiles_guard_write on membership.profiles;
create trigger profiles_guard_write
  before insert or update on membership.profiles
  for each row execute function membership.profiles_guard_write();

comment on column membership.profiles.photo_path is
  'Object path in bucket member-photos: <org_id>/<member_id>/<file> of one of the user''s own member rows (MEM-08).';
