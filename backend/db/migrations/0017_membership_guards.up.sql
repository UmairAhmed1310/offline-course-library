-- 0017_membership_guards (API-02 / API-04). Up migration. Requires 0001 to 0011.
-- Two rules that matter once admins can change members over HTTP.
--   1. A tenant cannot be left without an active owner by demoting, suspending, removing or erasing
--      one. This holds for the request role and the erasure role, also when they act at once.
--   2. For the request role (and any login that inherits it): only an owner makes an org_admin, or
--      changes one. (Before this, any admin could, which also went round the rule that only an owner
--      invites an admin.) Nobody makes a person an integration account, or the reverse.
-- Superusers (migrations, repairs) and redeeming a code are not affected.
-- Not covered: an owner whose user account is disabled still counts as an active owner.
-- No new SECURITY DEFINER function.

create function app.membership_rules() returns trigger
  language plpgsql volatile security invoker set search_path = ''
as $$
declare v_request boolean; v_actor text;
begin
  if exists (select 1 from pg_catalog.pg_roles r where r.rolname = current_user and (r.rolsuper or r.rolbypassrls)) then
    return new;
  end if;
  v_request := pg_catalog.pg_has_role(current_user, 'app_request', 'usage');
  if not v_request and current_user <> 'app_retention' then return new; end if;
  if v_request then v_actor := app.current_member_role(); end if;
  if tg_op = 'INSERT' then
    if v_request and new.role = 'org_admin' and v_actor is distinct from 'org_owner' then
      raise exception 'only an owner makes an admin' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_request and new.role is distinct from old.role and (new.role = 'integration' or old.role = 'integration') then
    raise exception 'an integration account keeps its role' using errcode = '42501';
  end if;
  if v_request and (new.role is distinct from old.role or new.status is distinct from old.status)
     and v_actor is distinct from 'org_owner' and (new.role = 'org_admin' or old.role = 'org_admin') then
    raise exception 'only an owner makes or changes an admin' using errcode = '42501';
  end if;
  if old.role = 'org_owner' and old.status = 'active' and (new.role <> 'org_owner' or new.status <> 'active') then
    -- One at a time per tenant, so that two owners cannot step down at once.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('olib:owners:' || old.tenant_id::text, 0));
    if not exists (select 1 from app.memberships m where m.tenant_id = old.tenant_id and m.id <> old.id
                     and m.role = 'org_owner' and m.status = 'active') then
      raise exception 'the last active owner stays' using errcode = 'OL003';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.membership_rules() from public;
create trigger memberships_rules before insert or update on app.memberships
  for each row execute function app.membership_rules();

insert into app.schema_migrations (version) values ('0017_membership_guards');
