-- Additive migration: allow Windows Laptop Shield devices to register
-- alongside Android and Web devices in the staging Supabase sync schema.

alter table public.devices
  drop constraint if exists devices_platform_check;

alter table public.devices
  add constraint devices_platform_check
  check (platform in ('android', 'web', 'windows'));
