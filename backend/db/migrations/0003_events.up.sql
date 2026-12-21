-- 0003_events (API-07, database part). Up migration. Requires 0001 and 0002.
-- Append-only learning events and an idempotent batch ingest function.
-- Test data only until the restore drill in ADR-0001 section 4A has passed.
--
-- What is NOT here: the HTTP endpoint, rate limits and cost controls (API-10), assignment
-- checks (API-06), derived reporting (API-08), retention and deletion (API-11).
-- The ingest function is SECURITY INVOKER: it runs as app_request, so tenant and role row
-- security from 0001 and 0002 applies to every statement in it.

create table app.events (
  tenant_id       uuid        not null,
  event_id        uuid        not null,
  membership_id   uuid        not null,          -- the learner: set from the server context, never from the payload
  device_id       text        not null check (length(device_id) between 1 and 100),
  device_sequence bigint      not null check (device_sequence >= 0),
  event_type      text        not null check (event_type in ('session_started', 'lesson_completed', 'activity_completed', 'assessment_completed')),
  course_id       text        not null check (length(course_id) between 1 and 100),
  package_hash    text        check (package_hash ~ '^sha256:[0-9a-f]{64}$'),
  item_id         text        check (length(item_id) between 1 and 200),
  outcome         text        check (outcome in ('correct', 'incorrect', 'partial', 'completed', 'skipped')),
  mode            text        check (mode in ('practice', 'assessment', 'review')),
  occurred_at     timestamptz not null,           -- client clock: advisory only
  received_at     timestamptz not null default now(), -- server clock: used for freshness
  schema_version  int         not null check (schema_version = 1),
  primary key (tenant_id, event_id),
  foreign key (tenant_id, membership_id) references app.memberships (tenant_id, id) on delete restrict
);
-- A device cannot reuse a sequence number for a different event.
create unique index events_device_seq_uidx on app.events (tenant_id, membership_id, device_id, device_sequence);
create index events_member_received_idx on app.events (tenant_id, membership_id, received_at);

alter table app.events enable row level security;
alter table app.events force  row level security;

-- Read: admins the whole tenant; everyone their own events; instructors the events of the
-- members of their own groups.
create policy events_read on app.events for select to app_request
  using (tenant_id = app.current_tenant() and (
    app.is_admin()
    or membership_id = app.current_membership()
    or (app.current_member_role() = 'instructor' and membership_id in (
          select gm.membership_id from app.group_members gm where gm.group_id in (select app.my_group_ids())))));
-- Write: insert only, only for the caller's own membership. No update, no delete (append-only).
create policy events_insert on app.events for insert to app_request
  with check (tenant_id = app.current_tenant() and membership_id = app.current_membership());

grant select, insert on app.events to app_request;

-- Ingest a batch: {"events": [ {...}, ... ]}. Returns {accepted, duplicates, rejected, results[]}
-- with one result per event, in order: {index, event_id, status, reason}.
--   accepted   stored now
--   duplicate  already stored for this learner: acknowledged, not counted twice (safe retry)
--   rejected   not stored, with a reason the client can show under "needs attention"
-- The tenant, learner and role come from the request context (app.begin_request). A payload that
-- names tenant_id, learner_id, membership_id, user_id or role is rejected, not trusted.
-- Whole-batch limits raise an error and store nothing.
create function app.ingest_events(p_batch jsonb) returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  c_max_events constant int := 500;
  c_max_bytes  constant int := 1048576;
  c_allowed    constant text[] := array['event_id', 'device_id', 'device_sequence', 'event_type', 'course_id',
                                        'package_hash', 'item_id', 'outcome', 'mode', 'occurred_at', 'schema_version'];
  c_forbidden  constant text[] := array['tenant_id', 'learner_id', 'membership_id', 'user_id', 'role'];
  v_tenant  uuid := app.current_tenant();
  v_member  uuid := app.current_membership();
  v_ev jsonb; v_idx bigint; v_key text;
  v_results jsonb := '[]'::jsonb;
  v_acc int := 0; v_dup int := 0; v_rej int := 0;
  v_id uuid; v_status text; v_reason text;
  v_seq bigint; v_occ timestamptz; v_n int; v_own int;
begin
  if v_tenant is null or v_member is null then
    raise exception 'no request context' using errcode = '42501';
  end if;
  if app.current_member_role() = 'integration' then
    raise exception 'role cannot submit events' using errcode = '42501';
  end if;
  if jsonb_typeof(p_batch) is distinct from 'object' or jsonb_typeof(p_batch -> 'events') is distinct from 'array' then
    raise exception 'invalid_batch' using errcode = '22023';
  end if;
  if octet_length(p_batch::text) > c_max_bytes or jsonb_array_length(p_batch -> 'events') > c_max_events then
    raise exception 'batch_too_large' using errcode = '54000';
  end if;

  for v_ev, v_idx in select e.value, e.ordinality - 1 from jsonb_array_elements(p_batch -> 'events') with ordinality e loop
    v_status := null; v_reason := null; v_id := null;

    -- 1. Validate (no table access in this block).
    begin
      if jsonb_typeof(v_ev) is distinct from 'object' then
        v_reason := 'not_an_object';
      else
        for v_key in select jsonb_object_keys(v_ev) loop
          if v_key = any (c_forbidden) then v_reason := 'forbidden_field:' || v_key; exit;
          elsif v_key <> all (c_allowed) then v_reason := 'unknown_field'; exit;
          end if;
        end loop;
      end if;
      if v_reason is null then
        if jsonb_typeof(v_ev -> 'event_id') is distinct from 'string' then v_reason := 'invalid_event_id';
        else v_id := (v_ev ->> 'event_id')::uuid; end if;
      end if;
      if v_reason is null and (jsonb_typeof(v_ev -> 'schema_version') is distinct from 'number' or (v_ev ->> 'schema_version') is distinct from '1') then
        v_reason := 'unsupported_schema_version';
      end if;
      if v_reason is null and (jsonb_typeof(v_ev -> 'device_id') is distinct from 'string' or length(v_ev ->> 'device_id') not between 1 and 100) then
        v_reason := 'invalid_device_id';
      end if;
      if v_reason is null and (jsonb_typeof(v_ev -> 'device_sequence') is distinct from 'number'
          or (v_ev ->> 'device_sequence') !~ '^[0-9]{1,15}$') then
        v_reason := 'invalid_device_sequence';
      end if;
      if v_reason is null and (jsonb_typeof(v_ev -> 'course_id') is distinct from 'string' or length(v_ev ->> 'course_id') not between 1 and 100) then
        v_reason := 'invalid_course_id';
      end if;
      if v_reason is null and (jsonb_typeof(v_ev -> 'event_type') is distinct from 'string'
          or (v_ev ->> 'event_type') <> all (array['session_started', 'lesson_completed', 'activity_completed', 'assessment_completed'])) then
        v_reason := 'invalid_event_type';
      end if;
      if v_reason is null and v_ev ? 'package_hash' and (jsonb_typeof(v_ev -> 'package_hash') is distinct from 'string'
          or (v_ev ->> 'package_hash') !~ '^sha256:[0-9a-f]{64}$') then
        v_reason := 'invalid_package_hash';
      end if;
      if v_reason is null and v_ev ? 'item_id' and (jsonb_typeof(v_ev -> 'item_id') is distinct from 'string' or length(v_ev ->> 'item_id') not between 1 and 200) then
        v_reason := 'invalid_item_id';
      end if;
      if v_reason is null and v_ev ? 'outcome' and (jsonb_typeof(v_ev -> 'outcome') is distinct from 'string'
          or (v_ev ->> 'outcome') <> all (array['correct', 'incorrect', 'partial', 'completed', 'skipped'])) then
        v_reason := 'invalid_outcome';
      end if;
      if v_reason is null and v_ev ? 'mode' and (jsonb_typeof(v_ev -> 'mode') is distinct from 'string'
          or (v_ev ->> 'mode') <> all (array['practice', 'assessment', 'review'])) then
        v_reason := 'invalid_mode';
      end if;
      if v_reason is null then
        if jsonb_typeof(v_ev -> 'occurred_at') is distinct from 'string' then v_reason := 'invalid_occurred_at';
        else
          v_occ := (v_ev ->> 'occurred_at')::timestamptz;
          if v_occ > now() + interval '1 day' or v_occ < timestamptz '2020-01-01' then v_reason := 'occurred_at_out_of_range'; end if;
        end if;
      end if;
    exception when others then
      v_reason := coalesce(v_reason, 'invalid_event');
    end;

    -- 2. Store.
    if v_reason is null then
      v_seq := (v_ev ->> 'device_sequence')::bigint;
      begin
        insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id,
                                package_hash, item_id, outcome, mode, occurred_at, schema_version)
        values (v_tenant, v_id, v_member, v_ev ->> 'device_id', v_seq, v_ev ->> 'event_type', v_ev ->> 'course_id',
                v_ev ->> 'package_hash', v_ev ->> 'item_id', v_ev ->> 'outcome', v_ev ->> 'mode', v_occ, 1)
        on conflict do nothing;
        get diagnostics v_n = row_count;
      exception when check_violation or not_null_violation or string_data_right_truncation then
        v_n := -1;
      end;
      if v_n = 1 then
        v_status := 'accepted'; v_acc := v_acc + 1;
      elsif v_n = -1 then
        v_status := 'rejected'; v_reason := 'invalid_event'; v_rej := v_rej + 1;
      else
        -- Nothing inserted: a unique key already exists. Under row security this select only sees
        -- the caller's own events, so another learner's event id is never confirmed.
        select count(*) into v_own from app.events e
         where e.tenant_id = v_tenant and e.event_id = v_id and e.membership_id = v_member;
        if v_own = 1 then
          v_status := 'duplicate'; v_dup := v_dup + 1;
        else
          v_status := 'rejected'; v_reason := 'conflict'; v_rej := v_rej + 1;
        end if;
      end if;
    else
      v_status := 'rejected'; v_rej := v_rej + 1;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'index', v_idx, 'event_id', v_id, 'status', v_status, 'reason', v_reason));
  end loop;

  return jsonb_build_object('accepted', v_acc, 'duplicates', v_dup, 'rejected', v_rej, 'results', v_results);
end $$;

revoke all on function app.ingest_events(jsonb) from public;
grant execute on function app.ingest_events(jsonb) to app_request;

insert into app.schema_migrations (version) values ('0003_events');
