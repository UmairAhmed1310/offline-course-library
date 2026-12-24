-- 0007_reporting (API-08). Rollback. DESTROYS registered course outlines (dump the table first);
-- reports are computed, so no learning data is lost. Restores audit_row to its 0006 text.
-- Audit rows about outlines stay.
drop function app.report_sync_health();
drop function app.report_assessment(uuid);
drop function app.report_module_progress(uuid);
drop function app.report_completion(uuid);
drop function app.report_targets(uuid);
drop function app.require_staff();
drop table app.release_outlines;   -- also drops its triggers, policies and grants
drop function app.release_outline_guard();
create or replace function app.audit_row() returns trigger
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
    when 'tenant_retention' then v_fields := array['retention_days'];      v_entity_type := 'tenant_retention';
    when 'assignments'   then v_fields := array['course_id', 'course_version', 'release_sequence', 'package_hash', 'group_id', 'membership_id', 'due_at', 'status']; v_entity_type := 'assignment';
    else raise exception 'audit_row: table not audited';
  end case;

  v_rec := case when tg_op = 'DELETE' then old else new end;
  v_row := to_jsonb(v_rec);
  v_tenant := case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid else (v_row ->> 'tenant_id')::uuid end;
  v_entity := case when tg_table_name = 'group_members' then (v_row ->> 'membership_id')::uuid
                   when tg_table_name = 'tenant_retention' then (v_row ->> 'tenant_id')::uuid
                   else (v_row ->> 'id')::uuid end;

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
delete from app.schema_migrations where version = '0007_reporting';
