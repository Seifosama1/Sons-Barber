-- =============================================
-- Migration 029: Email Auth & Password Reset
-- Run this in: Supabase Dashboard > SQL Editor
-- =============================================

-- 1. Add email column to profiles
alter table public.profiles
  add column if not exists email text;

-- 2. Update handle_new_user() trigger to store email instead of birthday
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, name, phone, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', 'مستخدم'),
    coalesce(new.raw_user_meta_data->>'phone', ''),
    coalesce(new.raw_user_meta_data->>'email', new.email),
    coalesce(new.raw_user_meta_data->>'role', 'client')
  )
  on conflict (phone) do update
    set email = excluded.email;
  return new;
end;
$$;

-- 3. Secure RPC to look up email by phone during login (bypasses RLS safely)
create or replace function public.get_email_by_phone(p_phone text)
returns text
language sql
security definer
stable
as $$
  select email from public.profiles where phone = p_phone limit 1;
$$;

grant execute on function public.get_email_by_phone(text) to anon, authenticated;
