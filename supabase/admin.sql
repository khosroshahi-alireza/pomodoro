-- Admin panel: "last seen" per user. Run once in Supabase Dashboard > SQL Editor.
-- Contains NO secrets. Access control is enforced here, on the server.

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.admins enable row level security;
-- No policies on purpose: clients can never read or write this table.

create or replace function public.admin_last_seen()
returns table (username text, last_seen timestamptz)
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not exists (select 1 from public.admins a where a.user_id = auth.uid()) then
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

revoke all on function public.admin_last_seen() from public, anon;
grant execute on function public.admin_last_seen() to authenticated;

-- After creating your own account in the app, add yourself (replace the UUID,
-- find it in Authentication > Users). Do this in the SQL Editor only, never commit it:
--   insert into public.admins (user_id) values ('YOUR-USER-UUID');
