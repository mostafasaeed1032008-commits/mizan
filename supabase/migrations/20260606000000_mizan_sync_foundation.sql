-- Additive foundation for staged Android/Web sync. Existing Neon tables are
-- intentionally untouched; this migration is for the Supabase staging project.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  daily_usage_sync_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id)
  values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_auth_user();

insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute procedure public.set_updated_at();

create table if not exists public.devices (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 80),
  platform text not null check (platform in ('android', 'web')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, id)
);

create index if not exists devices_user_active_idx
  on public.devices (user_id, last_seen_at desc)
  where revoked_at is null;

-- This table contains daily category totals only. App names, package names,
-- URLs, and per-app usage are deliberately not accepted or stored.
create table if not exists public.daily_usage_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id uuid not null,
  device_id uuid not null,
  local_date date not null,
  timezone text not null check (char_length(timezone) between 1 and 64),
  category text not null check (
    category in (
      'communication',
      'education',
      'focus',
      'games',
      'other',
      'social',
      'video'
    )
  ),
  minutes smallint not null check (minutes between 0 and 1440),
  received_at timestamptz not null default now(),
  primary key (user_id, event_id),
  unique (user_id, device_id, local_date, category),
  foreign key (user_id, device_id)
    references public.devices (user_id, id)
    on delete cascade
);

create index if not exists daily_usage_events_user_date_idx
  on public.daily_usage_events (user_id, local_date);

alter table public.profiles enable row level security;
alter table public.devices enable row level security;
alter table public.daily_usage_events enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists devices_select_own on public.devices;
create policy devices_select_own
  on public.devices for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists devices_insert_own on public.devices;
create policy devices_insert_own
  on public.devices for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists devices_update_own on public.devices;
create policy devices_update_own
  on public.devices for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists daily_usage_events_select_own on public.daily_usage_events;
create policy daily_usage_events_select_own
  on public.daily_usage_events for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists daily_usage_events_insert_with_consent on public.daily_usage_events;
create policy daily_usage_events_insert_with_consent
  on public.daily_usage_events for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.daily_usage_sync_enabled
    )
    and exists (
      select 1
      from public.devices d
      where d.id = daily_usage_events.device_id
        and d.user_id = (select auth.uid())
        and d.revoked_at is null
    )
  );

drop policy if exists daily_usage_events_delete_own on public.daily_usage_events;
create policy daily_usage_events_delete_own
  on public.daily_usage_events for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.devices from anon, authenticated;
revoke all on table public.daily_usage_events from anon, authenticated;

grant select, update on table public.profiles to authenticated;
grant select, insert, update on table public.devices to authenticated;
grant select, insert, delete on table public.daily_usage_events to authenticated;
