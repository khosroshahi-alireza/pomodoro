-- Admin panel: "last seen" per user. Run once in Supabase Dashboard > SQL Editor.
-- Contains NO secrets. All access control is enforced HERE, on the server.
-- admin.html is a dumb client: it never trusts itself for authorization. It simply calls the
-- RPC below, which refuses anyone not in the allowlist. There is no client-side admin check to
-- bypass and no service_role key anywhere in the app.

-- 1) Allowlist table. RLS is ON with NO policies, so NO client (anon or authenticated) can
--    ever read or write it directly. Only the SECURITY DEFINER function below touches it, and
--    only after verifying the caller.
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.admins enable row level security;

-- 2) The only admin entry point. SECURITY DEFINER lets it read auth.users + pomodoro_data
--    across RLS on purpose (that is what an admin summary needs); the caller check is what
--    keeps it safe. search_path is pinned so it cannot be hijacked.
create or replace function public.admin_last_seen()
returns table (username text, last_seen timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Server-side gate: only an allowlisted, logged-in user may proceed.
  if auth.uid() is null
     or not exists (select 1 from public.admins a where a.user_id = auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select split_part(u.email, '@', 1)::text,
           greatest(u.last_sign_in_at, p.updated_at)
    from auth.users u
    left join public.pomodoro_data p on p.user_id = u.id
    order by 2 desc nulls last;
end;
$$;

-- 3) Least privilege: nobody anonymous can call it; only authenticated users can, and even then
--    the function itself rejects non-admins.
revoke all on function public.admin_last_seen() from public, anon;
grant execute on function public.admin_last_seen() to authenticated;

-- ---------------------------------------------------------------------------
-- Grant yourself admin (run in the SQL Editor only — NEVER commit the UUID):
--   insert into public.admins (user_id) values ('YOUR-USER-UUID');
-- Find YOUR-USER-UUID in Authentication > Users.
-- Revoke an admin:  delete from public.admins where user_id = 'THE-UUID';
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- VERIFICATION (run these to prove the security model, then delete the results):
--
-- a) Per-user data is locked down by RLS (must return true):
--      select relrowsecurity from pg_class where relname = 'pomodoro_data';
--
-- b) The allowlist table is unreadable by clients (RLS on, no policies):
--      select relrowsecurity from pg_class where relname = 'admins';
--      select count(*) from pg_policies where tablename = 'admins';   -- expect 0
--
-- c) The admin function is definer + allowlist-gated:
--      select proconfig, prosecdef from pg_proc where proname = 'admin_last_seen';
--      -- prosecdef = true, proconfig includes search_path
--
-- d) From a NON-admin browser session, calling the RPC must fail with 'forbidden':
--      POST {SUPABASE_URL}/rest/v1/rpc/admin_last_seen
--      headers: apikey: <publishable>, Authorization: Bearer <non-admin user JWT>
--      expect HTTP 4xx / {"error":"forbidden"}
-- ---------------------------------------------------------------------------
