-- Phase 1: minimal sync ledger.
-- Writes are performed by backend Edge Functions with service_role.
-- Authenticated clients can only read their own rows.

create table if not exists public.sync_changes (
  server_seq bigserial primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  entity text not null
    check (entity in (
      'user_settings',
      'schedule_blocks',
      'daily_usage_events',
      'study_sessions',
      'habit_logs'
    )),
  entity_id uuid not null,
  op_id uuid not null,
  op_type text not null check (op_type in ('UPSERT', 'DELETE')),
  payload jsonb not null,
  origin text not null check (origin in ('android', 'web', 'server')),
  device_id uuid not null,
  revision bigint not null default 0,
  client_updated_at timestamptz not null,
  changed_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists sync_changes_user_seq_idx
  on public.sync_changes (user_id, server_seq);

create index if not exists sync_changes_user_op_idx
  on public.sync_changes (user_id, op_id);

do $$
begin
  alter table public.sync_changes
    add constraint sync_changes_user_op_uidx unique (user_id, op_id);
exception
  when duplicate_object then null;
end $$;

create table if not exists public.sync_cursors (
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid not null,
  last_server_seq bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

create table if not exists public.applied_ops (
  user_id uuid not null references auth.users (id) on delete cascade,
  op_id uuid not null,
  applied_at timestamptz not null default now(),
  primary key (user_id, op_id)
);

alter table public.sync_changes enable row level security;
alter table public.sync_cursors enable row level security;
alter table public.applied_ops enable row level security;

drop policy if exists sync_changes_select_own on public.sync_changes;
create policy sync_changes_select_own
  on public.sync_changes for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists sync_cursors_select_own on public.sync_cursors;
create policy sync_cursors_select_own
  on public.sync_cursors for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists applied_ops_select_own on public.applied_ops;
create policy applied_ops_select_own
  on public.applied_ops for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.sync_changes from anon, authenticated;
revoke all on table public.sync_cursors from anon, authenticated;
revoke all on table public.applied_ops from anon, authenticated;

grant select on table public.sync_changes to authenticated;
grant select on table public.sync_cursors to authenticated;
grant select on table public.applied_ops to authenticated;
