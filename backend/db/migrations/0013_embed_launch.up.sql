-- 0013_embed_launch (INT-01). Up migration. Requires 0001 and 0002. (0006 is API-06, 0007 is API-08.)
-- One-time embed launch codes. Only the SHA-256 of a code is stored.
-- REVIEW NOTE (high tier): adds two SECURITY DEFINER functions, same rules as 0002.
create table app.embed_launches (
  tenant_id     uuid not null,
  code_hash     text not null primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  membership_id uuid not null,
  issued_by     uuid not null,
  parent_origin text not null check (length(parent_origin) <= 300 and parent_origin ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?$'),
  course_id     text check (course_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null check (expires_at <= created_at + interval '5 minutes'),
  redeemed_at   timestamptz,
  foreign key (tenant_id, membership_id) references app.memberships (tenant_id, id) on delete cascade,
  foreign key (tenant_id, issued_by) references app.memberships (tenant_id, id) on delete cascade
);
alter table app.embed_launches enable row level security;
alter table app.embed_launches force row level security;
create policy embed_launches_definer on app.embed_launches for all to app_definer using (true) with check (true);
grant select, insert, update, delete on app.embed_launches to app_definer;

-- Issue: the caller must have started a request (app.begin_request) as an integration or admin.
-- The target must be an active LEARNER of the same tenant, so a partner can never launch as staff.
create function app.create_embed_launch(p_hash text, p_membership uuid, p_origin text, p_course text, p_ttl int)
  returns timestamptz language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant();
  v_expires timestamptz;
begin
  if v_tenant is null or app.current_member_role() is null
     or app.current_member_role() not in ('integration', 'org_owner', 'org_admin') then
    raise exception 'launch not allowed' using errcode = '42501';
  end if;
  if p_ttl is null or p_ttl < 10 or p_ttl > 300 then
    raise exception 'bad ttl' using errcode = '22023';
  end if;
  if not exists (select 1 from app.memberships m join app.users u on u.id = m.user_id
                  where m.tenant_id = v_tenant and m.id = p_membership and m.role = 'learner'
                    and m.status = 'active' and u.status = 'active') then
    raise exception 'launch not allowed' using errcode = '42501';
  end if;
  delete from app.embed_launches l where l.tenant_id = v_tenant and l.expires_at < now() - interval '1 day';
  v_expires := now() + pg_catalog.make_interval(secs => p_ttl);
  insert into app.embed_launches (tenant_id, code_hash, membership_id, issued_by, parent_origin, course_id, expires_at)
    values (v_tenant, p_hash, p_membership, app.current_membership(), p_origin, p_course, v_expires);
  return v_expires;
end $$;

-- Redeem: one UPDATE, so of two simultaneous attempts only one gets the row.
-- Membership, user and tenant must STILL be active, and the target still a learner.
create function app.redeem_embed_launch(p_hash text)
  returns table (user_id uuid, tenant_id uuid, parent_origin text, course_id text)
  language sql volatile security definer set search_path = ''
as $$
  update app.embed_launches l set redeemed_at = now()
    from app.memberships m, app.users u, app.tenants t
   where l.code_hash = p_hash and l.redeemed_at is null and l.expires_at > now()
     and m.tenant_id = l.tenant_id and m.id = l.membership_id and m.role = 'learner' and m.status = 'active'
     and u.id = m.user_id and u.status = 'active'
     and t.id = l.tenant_id and t.status = 'active'
  returning m.user_id, l.tenant_id, l.parent_origin, l.course_id
$$;

alter function app.create_embed_launch(text, uuid, text, text, int) owner to app_definer;
alter function app.redeem_embed_launch(text) owner to app_definer;
revoke all on function app.create_embed_launch(text, uuid, text, text, int) from public;
revoke all on function app.redeem_embed_launch(text) from public;
grant execute on function app.current_tenant() to app_definer;
grant execute on function app.create_embed_launch(text, uuid, text, text, int) to app_request;
grant execute on function app.redeem_embed_launch(text) to app_identity;

-- Erasure (API-11): when the retention role marks a membership erased, its launch rows go too.
-- A trigger (not SECURITY DEFINER), so erase_member is not redefined here.
grant select (tenant_id, membership_id, issued_by), delete on app.embed_launches to app_retention;
create policy embed_launches_ret_read   on app.embed_launches for select to app_retention using (true);
create policy embed_launches_ret_delete on app.embed_launches for delete to app_retention using (true);
create function app.drop_erased_launches() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  delete from app.embed_launches l
   where l.tenant_id = new.tenant_id and (l.membership_id = new.id or l.issued_by = new.id);
  return null;
end $$;
create trigger embed_launches_erasure after update of status on app.memberships
  for each row when (new.status = 'erased' and current_user = 'app_retention')
  execute function app.drop_erased_launches();

insert into app.schema_migrations (version) values ('0013_embed_launch');
