-- Phase 1: per-user settings and timezone.
-- Additive only. Does not touch existing Neon tables or production data.

alter table if exists public.profiles
  add column if not exists timezone text not null default 'Africa/Cairo',
  add column if not exists display_name text;

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  daily_distracting_limit_minutes integer not null default 60
    check (daily_distracting_limit_minutes between 0 and 720),
  nightly_report_hour integer not null default 23
    check (nightly_report_hour between 0 and 23),
  nightly_report_minute integer not null default 30
    check (nightly_report_minute between 0 and 59),
  alert_on_limit boolean not null default true,
  alert_on_tamper boolean not null default true,
  alert_on_protection_loss boolean not null default true,
  send_nightly_report_to_friend boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Reuse the existing set_updated_at() from the sync foundation migration.
drop trigger if exists user_settings_set_updated_at on public.user_settings;
create trigger user_settings_set_updated_at
  before update on public.user_settings
  for each row execute procedure public.set_updated_at();

create or replace function public.handle_new_user_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_user_settings() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_settings on auth.users;
create trigger on_auth_user_created_settings
  after insert on auth.users
  for each row execute procedure public.handle_new_user_settings();

insert into public.user_settings (user_id)
select id from auth.users
on conflict (user_id) do nothing;

alter table public.user_settings enable row level security;

drop policy if exists user_settings_select_own on public.user_settings;
create policy user_settings_select_own
  on public.user_settings for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_settings_update_own on public.user_settings;
create policy user_settings_update_own
  on public.user_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.user_settings from anon, authenticated;
grant select, update on table public.user_settings to authenticated;
