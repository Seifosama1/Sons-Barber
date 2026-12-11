-- Migration 032: Ensure client_code generation on signup + RLS policies for admin & client viewing

-- 1. Ensure client_code column exists on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS client_code char(6) UNIQUE;

-- 2. Function to generate a unique 6-digit numeric client code
CREATE OR REPLACE FUNCTION public.generate_client_code()
RETURNS char(6)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  chars  text := '0123456789';
  code   text := '';
  i      int;
  exists boolean;
BEGIN
  LOOP
    code := '';
    FOR i IN 1..6 LOOP
      code := code || substr(chars, floor(random() * length(chars) + 1)::int, 1);
    END LOOP;
    SELECT COUNT(*) > 0 INTO exists FROM public.profiles WHERE client_code = code;
    EXIT WHEN NOT exists;
  END LOOP;
  RETURN code;
END;
$$;

-- 3. Trigger function to assign client_code for every new client on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_code char(6);
BEGIN
  v_role := COALESCE(NEW.raw_user_meta_data->>'role', 'client');
  IF v_role = 'client' THEN
    v_code := public.generate_client_code();
  END IF;

  INSERT INTO public.profiles (id, name, phone, birthday, role, client_code)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'name', ''),
    COALESCE(NEW.raw_user_meta_data->>'phone', NEW.phone, ''),
    NULLIF(NEW.raw_user_meta_data->>'birthday', '')::date,
    v_role,
    v_code
  )
  ON CONFLICT (id) DO UPDATE
    SET client_code = COALESCE(public.profiles.client_code, EXCLUDED.client_code);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 4. Backfill any existing clients without a client_code
UPDATE public.profiles
SET client_code = public.generate_client_code()
WHERE role = 'client' AND client_code IS NULL;

-- 5. RLS policies on public.profiles for viewing client_code
-- Use a SECURITY DEFINER helper to avoid infinite recursion when other tables'
-- RLS policies (like waitlist/appointments) query public.profiles.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid());
