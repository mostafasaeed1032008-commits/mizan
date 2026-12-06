-- Trigger functions are not RPC endpoints; only the database owner should
-- execute them directly.
revoke all on function public.handle_new_auth_user() from anon, authenticated;
revoke all on function public.set_updated_at() from anon, authenticated;
