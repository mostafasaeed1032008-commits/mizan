-- Rollback for 20261224000000_add_windows_platform.sql
-- Fails safely if any windows devices exist, preventing silent data loss.

alter table public.devices
  drop constraint if exists devices_platform_check;

alter table public.devices
  add constraint devices_platform_check
  check (platform in ('android', 'web'));
