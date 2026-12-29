-- 0016_invitations (API-03 / API-02). Up migration. Requires 0001 to 0011.
-- How a person who has signed in gets into a tenant, without storing an email address or a name
-- (ADR-0003). An admin makes a single-use code with an expiry; only its SHA-256 is stored. The person
-- who holds the code redeems it and gets a membership, optionally in one class or group.
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- REVIEW NOTE (high tier): one new SECURITY DEFINER function, app.redeem_invitation, owned by the new
-- NOLOGIN role app_inviter (not app_definer), because the caller is not a member of any tenant yet.
-- Only app_identity may run it. audit_row is replaced to cover the new table.
-- The code is a bearer secret: whoever has it can use it once. That is why it expires, can be
-- revoked, stops working when its creator is no longer an admin, and can never make an owner.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_inviter') then
    create role app_inviter nologin nosuperuser nobypassrls;
  end if;
end $$;
grant app_inviter to current_user;  -- to hand function ownership to it
grant usage on schema app to app_inviter;

create table app.invitations (
  tenant_id   uuid        not null references app.tenants (id) on delete restrict,
  id          uuid        not null default gen_random_uuid(),
  code_hash   text        not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  role        text        not null check (role in ('org_admin', 'instructor', 'learner')),
  group_id    uuid,
  created_by  uuid        not null,           -- a membership id; no foreign key, like the audit log
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  redeemed_at timestamptz,
  redeemed_membership_id uuid,
  primary key (tenant_id, id),
  foreign key (tenant_id, group_id) references app.groups (tenant_id, id) on delete cascade,
  check (expires_at > created_at and expires_at <= created_at + interval '336 hours'),
  check ((redeemed_at is null) = (redeemed_membership_id is null))
);
alter table app.invitations enable row level security;
alter table app.invitations force  row level security;

-- Admins of the tenant read, make and revoke. Only an owner makes an admin invitation.
create policy invitations_read on app.invitations for select to app_request
  using (tenant_id = app.current_tenant() and app.is_admin());
create policy invitations_insert on app.invitations for insert to app_request
  with check (tenant_id = app.current_tenant() and app.is_admin() and created_by = app.current_membership()
    and created_at = now() and revoked_at is null and redeemed_at is null
    and (role <> 'org_admin' or app.current_member_role() = 'org_owner'));
create policy invitations_revoke on app.invitations for update to app_request
  using (tenant_id = app.current_tenant() and app.is_admin() and redeemed_at is null)
  with check (tenant_id = app.current_tenant() and app.is_admin() and revoked_at is not null);
grant select (tenant_id, id, role, group_id, created_by, created_at, expires_at, revoked_at, redeemed_at, redeemed_membership_id)
  on app.invitations to app_request;
grant insert (tenant_id, code_hash, role, group_id, created_by, expires_at) on app.invitations to app_request;
grant update (revoked_at) on app.invitations to app_request;

-- What redeeming needs, and nothing else.
grant select on app.invitations, app.tenants, app.users, app.memberships, app.groups to app_inviter;
grant insert (auth_issuer, auth_subject, kind) on app.users to app_inviter;
grant insert (tenant_id, user_id, role, status) on app.memberships to app_inviter;
grant insert (tenant_id, group_id, membership_id) on app.group_members to app_inviter;
grant update (redeemed_at, redeemed_membership_id) on app.invitations to app_inviter;
create policy invitations_inv_read   on app.invitations   for select to app_inviter using (true);
create policy invitations_inv_update on app.invitations   for update to app_inviter
  using (true) with check (redeemed_at is not null);  -- also lets the function lock the row
create policy tenants_inv_read       on app.tenants       for select to app_inviter using (true);
create policy users_inv_read         on app.users         for select to app_inviter using (true);
create policy users_inv_insert       on app.users         for insert to app_inviter with check (kind = 'person');
create policy memberships_inv_read   on app.memberships   for select to app_inviter using (true);
create policy memberships_inv_insert on app.memberships   for insert to app_inviter
  with check (role in ('org_admin', 'instructor', 'learner') and status = 'active');
create policy groups_inv_read        on app.groups        for select to app_inviter using (true);
create policy group_members_inv_insert on app.group_members for insert to app_inviter with check (true);
-- To see whether the creator's role or status changed after making a code.
grant select (tenant_id, occurred_at, action, entity_type, entity_id) on app.audit_log to app_inviter;
create policy audit_inv_read on app.audit_log for select to app_inviter using (entity_type = 'membership');

-- Make an invitation for the current tenant. The caller makes the code and passes only its hash.
create function app.create_invitation(p_code_hash text, p_role text, p_group uuid default null, p_hours int default 72)
  returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant();
  v_id uuid; v_expires timestamptz;
begin
  if v_tenant is null or app.current_membership() is null or not app.is_admin() then
    raise exception 'invitations are for tenant admins' using errcode = '42501';
  end if;
  if p_hours is null or p_hours < 1 or p_hours > 336 then raise exception 'hours out of range' using errcode = '22023'; end if;
  if p_role is null or p_role not in ('org_admin', 'instructor', 'learner') then
    raise exception 'role cannot be invited' using errcode = '22023';
  end if;
  if p_group is not null and not exists (
       select 1 from app.groups g where g.tenant_id = v_tenant and g.id = p_group and g.status = 'active') then
    raise exception 'no such active group' using errcode = '22023';
  end if;
  -- One at a time per tenant, so that the cap holds.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('olib:invite:' || v_tenant::text, 0));
  if (select count(*) from app.invitations i where i.tenant_id = v_tenant
        and i.redeemed_at is null and i.revoked_at is null and i.expires_at > now()) >= 500 then
    raise exception 'too many open invitations' using errcode = 'OL002';
  end if;
  v_expires := now() + pg_catalog.make_interval(hours => p_hours);
  insert into app.invitations (tenant_id, code_hash, role, group_id, created_by, expires_at)
  values (v_tenant, p_code_hash, p_role, p_group, app.current_membership(), v_expires)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'role', p_role, 'group_id', p_group, 'expires_at', v_expires);
end $$;

-- Redeem a code for the identity in a VERIFIED token. Every way a code can be unusable gives the same
-- error, so it says nothing about other people's invitations. Repeating it with the same identity
-- returns the same answer, in case the first reply was lost.
create function app.redeem_invitation(p_issuer text, p_subject text, p_code_hash text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_inv app.invitations%rowtype;
  v_user uuid; v_kind text; v_status text; v_member uuid;
begin
  -- "for update" makes two redeemers of one code take turns; the second sees it used.
  select * into v_inv from app.invitations i where i.code_hash = p_code_hash for update;
  if not found then raise exception 'invalid_code' using errcode = 'P0002'; end if;
  select u.id into v_user from app.users u where u.auth_issuer = p_issuer and u.auth_subject = p_subject;

  if v_inv.redeemed_at is not null then
    if exists (select 1 from app.memberships m where m.tenant_id = v_inv.tenant_id
                 and m.id = v_inv.redeemed_membership_id and m.user_id = v_user and m.status = 'active') then
      return jsonb_build_object('tenant_id', v_inv.tenant_id, 'role', v_inv.role, 'repeated', true);
    end if;
    raise exception 'invalid_code' using errcode = 'P0002';
  end if;

  if v_inv.revoked_at is not null or v_inv.expires_at <= now()
     or not exists (select 1 from app.tenants t where t.id = v_inv.tenant_id and t.status = 'active')
     or not exists (select 1 from app.memberships c join app.users cu on cu.id = c.user_id
                     where c.tenant_id = v_inv.tenant_id and c.id = v_inv.created_by and c.status = 'active' and cu.status = 'active'
                       and (c.role = 'org_owner' or (c.role = 'org_admin' and v_inv.role <> 'org_admin')))
     -- Any change to the creator's role or status voids their codes for good, so that suspending a
     -- compromised account and restoring it does not bring back codes made with it.
     or exists (select 1 from app.audit_log a
                 where a.tenant_id = v_inv.tenant_id and a.entity_type = 'membership' and a.entity_id = v_inv.created_by
                   and a.action = 'membership.updated' and a.occurred_at > v_inv.created_at)
     or (v_inv.group_id is not null and not exists (
          select 1 from app.groups g where g.tenant_id = v_inv.tenant_id and g.id = v_inv.group_id and g.status = 'active'))
  then raise exception 'invalid_code' using errcode = 'P0002'; end if;

  if v_user is null then
    insert into app.users (auth_issuer, auth_subject, kind) values (p_issuer, p_subject, 'person')
    on conflict (auth_issuer, auth_subject) do nothing;
    select u.id into v_user from app.users u where u.auth_issuer = p_issuer and u.auth_subject = p_subject;
  end if;
  -- The same lock erasure takes for this person (0011), then look again.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('olib:user:' || v_user::text, 0));
  select u.kind, u.status into v_kind, v_status from app.users u where u.id = v_user and u.auth_subject = p_subject;
  if v_kind is distinct from 'person' or v_status is distinct from 'active' then
    raise exception 'this identity cannot join' using errcode = '42501';
  end if;

  -- A code never changes an existing membership: a removed or suspended person is an admin's decision.
  if exists (select 1 from app.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = v_user) then
    raise exception 'already_member' using errcode = 'OL001';
  end if;
  insert into app.memberships (tenant_id, user_id, role, status) values (v_inv.tenant_id, v_user, v_inv.role, 'active');
  select m.id into v_member from app.memberships m where m.tenant_id = v_inv.tenant_id and m.user_id = v_user;
  if v_inv.group_id is not null then
    insert into app.group_members (tenant_id, group_id, membership_id) values (v_inv.tenant_id, v_inv.group_id, v_member);
  end if;
  update app.invitations set redeemed_at = now(), redeemed_membership_id = v_member
   where tenant_id = v_inv.tenant_id and id = v_inv.id and redeemed_at is null;
  if not found then raise exception 'invalid_code' using errcode = 'P0002'; end if;  -- used meanwhile
  return jsonb_build_object('tenant_id', v_inv.tenant_id, 'role', v_inv.role, 'repeated', false);
end $$;

grant create on schema app to app_inviter;  -- only for the hand-over on the next line
alter function app.redeem_invitation(text, text, text) owner to app_inviter;
revoke create on schema app from app_inviter;
revoke all on function app.redeem_invitation(text, text, text) from public;
revoke all on function app.create_invitation(text, text, uuid, int) from public;
grant execute on function app.redeem_invitation(text, text, text) to app_identity;
grant execute on function app.create_invitation(text, text, uuid, int) to app_request;

-- Not measured. Every redeem attempt counts against the signed-in identity (a keyed hash of issuer
-- and subject); only refused codes count against the network address, which a class, or everyone
-- behind a proxy, may share.
insert into app.rate_limits values
  ('identity_invite', 'address_hash', 10, 900),
  ('address_invite',  'address_hash', 100, 900);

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
    when 'release_outlines' then v_fields := array['course_id', 'package_hash', 'item_count']; v_entity_type := 'release_outline';
    when 'invitations'   then v_fields := array['role', 'group_id', 'expires_at', 'revoked_at', 'redeemed_membership_id']; v_entity_type := 'invitation';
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
create trigger audit_invitations after insert or update or delete on app.invitations
  for each row execute function app.audit_row();

insert into app.schema_migrations (version) values ('0016_invitations');
