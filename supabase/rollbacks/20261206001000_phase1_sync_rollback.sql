-- Rollback for 20261206001000_phase1_sync.sql

drop table if exists public.applied_ops;
drop table if exists public.sync_cursors;
drop table if exists public.sync_changes;
