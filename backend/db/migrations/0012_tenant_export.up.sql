-- 0012_tenant_export (API-11, database part). Up migration. Requires 0001 to 0007 and 0009 to 0011.
-- One function that returns everything a tenant holds, as one JSON record per row.
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): no new SECURITY DEFINER function and no new grant on any table. The
-- function runs as the caller, so row security applies; it also filters on the current tenant.
-- Only org_owner and org_admin get past the first check. Every export writes 'export.requested'
-- to the audit log; the entry is kept only if the caller commits.
--
-- All records come from ONE statement, so they are a single consistent snapshot at any isolation
-- level. The first record is a header and the last an end record with the counts, so a cut-off
-- file can be detected.
--
-- NOT here: the HTTP path, download links and their expiry, rate limiting, import.

create function app.export_tenant() returns setof jsonb
  language plpgsql volatile security invoker set search_path = '' set timezone = 'UTC'
as $$
declare
  v_tenant uuid := app.current_tenant();
  v_rows bigint;
begin
  if v_tenant is null or app.current_membership() is null or not app.is_admin() then
    raise exception 'export is for tenant admins' using errcode = '42501';
  end if;

  return query
  with r (section, k1, k2, data) as (
    select 1, t.id::text, '', jsonb_build_object('type', 'tenant', 'data', to_jsonb(t))
      from app.tenants t where t.id = v_tenant
    union all
    -- Users: only people with a membership here, and only the identity columns. Their account
    -- status is shared between tenants and is not this tenant's data.
    select 2, u.id::text, '', jsonb_build_object('type', 'user', 'data',
             jsonb_build_object('id', u.id, 'auth_issuer', u.auth_issuer, 'auth_subject', u.auth_subject, 'kind', u.kind))
      from app.users u
     where exists (select 1 from app.memberships m where m.tenant_id = v_tenant and m.user_id = u.id)
    union all
    select 3, x.id::text, '', jsonb_build_object('type', 'membership', 'data', to_jsonb(x))
      from app.memberships x where x.tenant_id = v_tenant
    union all
    select 4, x.id::text, '', jsonb_build_object('type', 'group', 'data', to_jsonb(x))
      from app.groups x where x.tenant_id = v_tenant
    union all
    select 5, x.group_id::text, x.membership_id::text, jsonb_build_object('type', 'group_member', 'data', to_jsonb(x))
      from app.group_members x where x.tenant_id = v_tenant
    union all
    select 6, x.id::text, '', jsonb_build_object('type', 'assignment', 'data', to_jsonb(x))
      from app.assignments x where x.tenant_id = v_tenant
    union all
    select 7, x.id::text, '', jsonb_build_object('type', 'release_outline', 'data', to_jsonb(x))
      from app.release_outlines x where x.tenant_id = v_tenant
    union all
    select 8, x.event_id::text, '', jsonb_build_object('type', 'event', 'data', to_jsonb(x))
      from app.events x where x.tenant_id = v_tenant
    union all
    select 9, x.membership_id::text, concat_ws('|', x.course_id, x.package_hash, x.event_type, x.item_id),
             jsonb_build_object('type', 'kept_progress', 'data', to_jsonb(x))
      from app.kept_progress x where x.tenant_id = v_tenant
    union all
    select 10, x.tenant_id::text, '', jsonb_build_object('type', 'retention_setting', 'data', to_jsonb(x))
      from app.tenant_retention x where x.tenant_id = v_tenant
    union all
    -- padded so that the text order is the number order
    select 11, lpad(x.id::text, 20, '0'), '', jsonb_build_object('type', 'audit_entry', 'data', to_jsonb(x))
      from app.audit_log x where x.tenant_id = v_tenant
  ),
  o (section, k1, k2, data) as (
    select 0, '', '', jsonb_build_object('type', 'header', 'format', 'olib-tenant-export', 'format_version', 1,
                                          'tenant_id', v_tenant, 'exported_at', now())
    union all
    select section, k1, k2, data from r
    union all
    select 99, '', '', jsonb_build_object('type', 'end', 'records', (select count(*) from r),
             'counts', coalesce((select jsonb_object_agg(c.type, c.n)
                                   from (select r.data->>'type' as type, count(*) as n from r group by 1) c), '{}'::jsonb))
  )
  select o.data from o order by o.section, o.k1 collate "C", o.k2 collate "C";

  get diagnostics v_rows = row_count;
  perform app.audit_event('export.requested', 'tenant', v_tenant,
                          jsonb_build_object('format_version', 1, 'records', v_rows - 2));
end $$;

revoke all on function app.export_tenant() from public;
grant execute on function app.export_tenant() to app_request;

insert into app.schema_migrations (version) values ('0012_tenant_export');
