-- 0011_erasure_gaps (API-11). Up migration. Requires 0001 to 0007, 0009 and 0010; not 0008.
-- Closes ways an erasure could leave data or a sign-in identity behind (threat DL-3):
--   1. Ordinary roles can no longer delete a membership (use status 'removed') or move it to another
--      person or tenant.
--   2. The identity role can no longer change a user's kind, change a scrubbed user, or use the
--      reserved 'erased:' subject.
--   3. Nothing can be stored for an erased member, also by a request that started before erasure.
--   4. Two erasures of the same person run one after the other.
-- 3 and 4 use transaction advisory locks and assume the default READ COMMITTED isolation.
-- Applying it changes no data. REVIEW NOTE (high tier): no new SECURITY DEFINER function or grant.

create or replace function app.erased_status_guard() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
declare
  v_touches boolean;
  v_privileged boolean := current_user = 'app_retention'
    or exists (select 1 from pg_catalog.pg_roles r where r.rolname = current_user and (r.rolsuper or r.rolbypassrls));
begin
  -- Without the membership row, erasure has nothing to work from and the sign-in identity stays.
  if not v_privileged and tg_op = 'DELETE' then
    raise exception 'membership_is_kept: set status removed, or use the erasure process' using errcode = '42501';
  end if;
  if not v_privileged and tg_op = 'UPDATE' and (new.user_id is distinct from old.user_id or new.tenant_id is distinct from old.tenant_id) then
    raise exception 'membership_is_fixed: the person and tenant of a membership cannot change' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then v_touches := old.status = 'erased';
  elsif tg_op = 'INSERT' then v_touches := new.status = 'erased';
  else v_touches := new.status = 'erased' or old.status = 'erased';
  end if;
  if v_touches and current_user <> 'app_retention'
     and not exists (select 1 from pg_catalog.pg_roles r where r.rolname = current_user and (r.rolsuper or r.rolbypassrls)) then
    raise exception 'erased_is_reserved: use the erasure process' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function app.erased_member_link_guard() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  if new.membership_id is null then return new; end if; -- an assignment to a group
  -- Shared lock: erasure of this member waits for us, or we wait for it and then see 'erased'.
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('olib:member:' || new.membership_id::text, 0));
  if exists (select 1 from app.memberships m where m.tenant_id = new.tenant_id and m.id = new.membership_id and m.status = 'erased') then
    raise exception 'erased_is_reserved: the member is erased' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger events_erased_guard before insert or update on app.events
  for each row execute function app.erased_member_link_guard();
create trigger assignments_member_erased_guard before insert or update on app.assignments
  for each row execute function app.erased_member_link_guard();

create function app.identity_guard() returns trigger
  language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'app_retention'
     or exists (select 1 from pg_catalog.pg_roles r where r.rolname = current_user and (r.rolsuper or r.rolbypassrls)) then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.auth_subject like 'erased:%' then raise exception 'identity_is_erased' using errcode = '42501'; end if;
    if new.kind is distinct from old.kind then raise exception 'identity_kind_is_fixed' using errcode = '42501'; end if;
  end if;
  if new.auth_subject like 'erased:%' then raise exception 'identity_subject_is_reserved' using errcode = '42501'; end if;
  return new;
end $$;
revoke all on function app.identity_guard() from public;
create trigger users_identity_guard before insert or update on app.users
  for each row execute function app.identity_guard();

create or replace function app.erase_member(p_tenant uuid, p_membership uuid) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_user uuid; v_role text; v_status text; v_events int; v_scrubbed boolean := false;
  v_again boolean; v_links int; v_kept int; v_assigned int;
begin
  -- One erasure per person at a time (two tenants must not each see the other as still live), and
  -- wait for requests already writing for this member. The next statements then see their rows.
  select m.user_id into v_user from app.memberships m where m.tenant_id = p_tenant and m.id = p_membership;
  if found then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('olib:user:' || v_user::text, 0));
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('olib:member:' || p_membership::text, 0));
  end if;
  select m.user_id, m.role, m.status into v_user, v_role, v_status
    from app.memberships m where m.tenant_id = p_tenant and m.id = p_membership;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  -- 'erased' on the row is not proof that the data is gone (it could be set directly before 0009),
  -- so the steps below always run. Each of them is safe to repeat.
  v_again := v_status = 'erased';
  if v_role = 'org_owner' and v_status = 'active' and not exists (
       select 1 from app.memberships o
        where o.tenant_id = p_tenant and o.role = 'org_owner' and o.status = 'active' and o.id <> p_membership) then
    raise exception 'cannot erase the last active owner' using errcode = '23514';
  end if;

  with d as (delete from app.events e where e.tenant_id = p_tenant and e.membership_id = p_membership returning 1)
    select count(*) into v_events from d;
  delete from app.kept_progress p where p.tenant_id = p_tenant and p.membership_id = p_membership;
  get diagnostics v_kept = row_count;
  delete from app.group_members gm where gm.tenant_id = p_tenant and gm.membership_id = p_membership;
  get diagnostics v_links = row_count;
  delete from app.assignments a where a.tenant_id = p_tenant and a.membership_id = p_membership;
  get diagnostics v_assigned = row_count;
  update app.memberships set status = 'erased' where tenant_id = p_tenant and id = p_membership and status <> 'erased';

  if not exists (select 1 from app.memberships o where o.user_id = v_user and o.status <> 'erased') then
    update app.users set auth_subject = 'erased:' || v_user::text, status = 'disabled' where id = v_user and kind = 'person' and (auth_subject not like 'erased:%' or status <> 'disabled');
    v_scrubbed := found;
  end if;

  if v_again and v_events = 0 and v_kept = 0 and v_links = 0 and v_assigned = 0 and not v_scrubbed then
    return jsonb_build_object('already_erased', true);
  end if;

  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (p_tenant, null, 'system', 'member.erased', 'membership', p_membership,
          jsonb_build_object('events_deleted', v_events, 'identity_scrubbed', v_scrubbed));
  return jsonb_build_object('already_erased', false, 'events_deleted', v_events, 'identity_scrubbed', v_scrubbed);
end $$;

insert into app.schema_migrations (version) values ('0011_erasure_gaps');
