-- Rollback for 20261206002000_phase1_basic_schedule_blocks.sql

drop trigger if exists schedule_blocks_set_updated_at on public.schedule_blocks;
drop table if exists public.schedule_blocks;
