-- Phase 1: basic schedule_blocks.
-- No selected_packages column: app names stay local on Android.
-- Advanced recurrence and schedule_exceptions are deferred to MVP B.

create table if not exists public.schedule_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,

  kind text not null check (kind in (
    'study', 'focus', 'sleep', 'worship', 'boxing',
    'work', 'break', 'other'
  )),
  title text not null check (char_length(btrim(title)) between 1 and 200),

  subject_id uuid,
  project_id uuid,
  goal_id uuid,

  timezone text not null check (char_length(timezone) between 1 and 64),
  local_date date,
  start_local_time time not null,
  end_local_time time not null,
  starts_on date,
  ends_on date,

  recurrence_type text not null default 'none'
    check (recurrence_type in ('none', 'daily', 'weekdays', 'weekly', 'custom')),
  days_of_week_mask integer
    check (days_of_week_mask between 0 and 127),
  day_period text
    check (day_period in ('morning', 'afternoon', 'evening', 'night', 'custom')),
  recurrence_rrule text,

  blocking_mode text not null default 'none'
    check (blocking_mode in ('none', 'remind_only', 'focus', 'hard_block_distracting')),
  app_scope text not null default 'none'
    check (app_scope in ('none', 'all_distracting', 'local_selected')),
  uses_local_selection boolean not null default false,
  suppress_monitoring boolean not null default false,

  origin text not null default 'web'
    check (origin in ('android', 'web', 'server')),
  device_id uuid,
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists schedule_blocks_user_active_idx
  on public.schedule_blocks (user_id, starts_on)
  where deleted_at is null;

drop trigger if exists schedule_blocks_set_updated_at on public.schedule_blocks;
create trigger schedule_blocks_set_updated_at
  before update on public.schedule_blocks
  for each row execute procedure public.set_updated_at();

alter table public.schedule_blocks enable row level security;

drop policy if exists schedule_blocks_select_own on public.schedule_blocks;
create policy schedule_blocks_select_own
  on public.schedule_blocks for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists schedule_blocks_insert_own on public.schedule_blocks;
create policy schedule_blocks_insert_own
  on public.schedule_blocks for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists schedule_blocks_update_own on public.schedule_blocks;
create policy schedule_blocks_update_own
  on public.schedule_blocks for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists schedule_blocks_delete_own on public.schedule_blocks;
create policy schedule_blocks_delete_own
  on public.schedule_blocks for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.schedule_blocks from anon, authenticated;
grant select, insert, update, delete on table public.schedule_blocks to authenticated;
