-- Rollback for 20261206000000_phase1_user_settings.sql

drop trigger if exists on_auth_user_created_settings on auth.users;
drop function if exists public.handle_new_user_settings();
drop trigger if exists user_settings_set_updated_at on public.user_settings;
drop table if exists public.user_settings;

alter table public.profiles
  drop column if exists display_name,
  drop column if exists timezone;
