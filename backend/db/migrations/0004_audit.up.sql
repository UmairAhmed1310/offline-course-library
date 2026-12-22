-- 0004_audit (API-09, database part). Up migration. Requires 0001 to 0003.
-- Audit log of who changed what in a tenant, written by database triggers so that an API
-- mistake cannot skip it, plus one function for explicit events (exports, publishing, ...).
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): this adds three SECURITY DEFINER functions (audit_row, audit_event).
-- Each is owned by app_definer, has search_path fixed to empty, is not executable by PUBLIC, and
-- is pinned by the schema-audit test. The request role has NO insert right on app.audit_log.
-- NOT here: support/operator access (a platform path), exports, package publishing, deletion
-- and retention (API-05, API-11). Those will call audit_event or write their own rows.

create table app.audit_log (
  id                  bigint generated always as identity primary key,
  tenant_id           uuid        not null references app.tenants (id) on delete restrict,
  occurred_at         timestamptz not null default now(),
  actor_membership_id uuid,                      -- null when no request context (migration or admin job)
  actor_role          text        not null,      -- the role at the time; 'system' when there is no context
  action              text        not null check (action ~ '^[a-z_]+\.[a-z_]+$' and length(action) <= 60),
  entity_type         text        not null check (length(entity_type) between 1 and 40),
  entity_id           uuid,
  detail              jsonb       not null default '{}'::jsonb check (octet_length(detail::text) <= 4096)
);
-- No foreign key to memberships on purpose: the history must outlive a removed membership.
create index audit_log_tenant_time_idx on app.audit_log (tenant_id, occurred_at, id);

alter table app.audit_log enable row level security;
alter table app.audit_log force  row level security;

-- Read: admins of the tenant only. Nobody has an insert, update or delete policy except the definer role.
create policy audit_read on app.audit_log for select to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());
create policy audit_definer_insert on app.audit_log for insert to app_definer with check (true);
-- audit_event returns the new id, which needs read access for the definer role.
create policy audit_definer_read on app.audit_log for select to app_definer using (true);

grant select on app.audit_log to app_request;
grant select, insert on app.audit_log to app_definer;

-- Append-only, even for the table owner: updates, deletes and truncates are refused.
-- (A superuser can still drop the trigger. That is a migration-role action, visible in the database logs.)
create function app.audit_log_immutable() returns trigger
  language plpgsql set search_path = ''
as $$ begin raise exception 'audit_log is append-only' using errcode = '42501'; end $$;
create trigger audit_log_no_change before update or delete on app.audit_log
  for each row execute function app.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on app.audit_log
  for each statement execute function app.audit_log_immutable();

-- Row trigger for memberships, groups, group_members and tenants. Records only the listed
-- fields (no names, no email). An update that changes none of them writes nothing.
create function app.audit_row() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  v_fields text[]; v_entity_type text; v_rec record;
  v_row jsonb; v_old jsonb; v_new jsonb;
  v_tenant uuid; v_entity uuid; v_detail jsonb; v_verb text;
begin
  case tg_table_name
    when 'memberships'   then v_fields := array['user_id', 'role', 'status'];  v_entity_type := 'membership';
    when 'groups'        then v_fields := array['kind', 'status'];             v_entity_type := 'group';
    when 'group_members' then v_fields := array['group_id', 'membership_id'];  v_entity_type := 'group_member';
    when 'tenants'       then v_fields := array['status'];                     v_entity_type := 'tenant';
    else raise exception 'audit_row: table not audited';
  end case;

  v_rec := case when tg_op = 'DELETE' then old else new end;
  v_row := to_jsonb(v_rec);
  v_tenant := case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid else (v_row ->> 'tenant_id')::uuid end;
  v_entity := case when tg_table_name = 'group_members' then (v_row ->> 'membership_id')::uuid else (v_row ->> 'id')::uuid end;

  if tg_op in ('UPDATE', 'DELETE') then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_old from jsonb_each(to_jsonb(old)) as e(k, v) where k = any (v_fields);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_new from jsonb_each(to_jsonb(new)) as e(k, v) where k = any (v_fields);
  end if;

  if tg_op = 'UPDATE' then
    if v_old = v_new then return null; end if;
    v_verb := 'updated'; v_detail := jsonb_build_object('old', v_old, 'new', v_new);
  elsif tg_op = 'INSERT' then
    v_verb := 'created'; v_detail := jsonb_build_object('new', v_new);
  else
    v_verb := 'deleted'; v_detail := jsonb_build_object('old', v_old);
  end if;

  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (v_tenant, app.current_membership(), coalesce(app.current_member_role(), 'system'),
          v_entity_type || '.' || v_verb, v_entity_type, v_entity, v_detail);
  return null;
end $$;

create trigger audit_memberships   after insert or update or delete on app.memberships   for each row execute function app.audit_row();
create trigger audit_groups        after insert or update or delete on app.groups        for each row execute function app.audit_row();
create trigger audit_group_members after insert or update or delete on app.group_members for each row execute function app.audit_row();
create trigger audit_tenants       after insert or update or delete on app.tenants       for each row execute function app.audit_row();

-- Explicit events from the API, for example 'export.requested'. Tenant and actor come from the
-- request context; the caller cannot choose them. The detail must not hold personal data.
create function app.audit_event(p_action text, p_entity_type text, p_entity_id uuid default null, p_detail jsonb default '{}'::jsonb)
  returns bigint
  language plpgsql security definer set search_path = ''
as $$
declare v_id bigint;
begin
  if app.current_tenant() is null or app.current_membership() is null then
    raise exception 'no request context' using errcode = '42501';
  end if;
  insert into app.audit_log (tenant_id, actor_membership_id, actor_role, action, entity_type, entity_id, detail)
  values (app.current_tenant(), app.current_membership(), app.current_member_role(), p_action, p_entity_type, p_entity_id, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end $$;

alter function app.audit_row() owner to app_definer;
alter function app.audit_event(text, text, uuid, jsonb) owner to app_definer;
revoke all on function app.audit_row() from public;
revoke all on function app.audit_event(text, text, uuid, jsonb) from public;
grant execute on function app.audit_event(text, text, uuid, jsonb) to app_request;

insert into app.schema_migrations (version) values ('0004_audit');
