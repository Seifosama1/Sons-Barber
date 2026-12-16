-- Migration 033: Admin Barber role support
-- Adds is_admin_barber flag to profiles, partial index, helper function,
-- and updates RLS policies for profiles, appointments, and services
-- so an admin barber has the same permissions as admin for:
--   1. Accepting/rejecting client booking requests (appointments)
--   2. Adding/editing/deleting clients and barbers (profiles)
--   3. Adding/editing/deleting services and setting sales/discounts (services)

-- 1. Add is_admin_barber column to profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_admin_barber boolean NOT NULL DEFAULT false;

-- 2. Partial index for fast lookup of admin barbers
CREATE INDEX IF NOT EXISTS idx_profiles_is_admin_barber
  ON public.profiles (is_admin_barber)
  WHERE is_admin_barber = true;

-- 3. Helper function: true for full admins OR barbers with is_admin_barber = true
CREATE OR REPLACE FUNCTION public.is_admin_or_admin_barber()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND (
        role = 'admin'
        OR (role = 'barber' AND is_admin_barber = true)
      )
  );
$$;

-- 4. Update profiles RLS policies
DROP POLICY IF EXISTS "Admins read all profiles" ON public.profiles;
CREATE POLICY "Admins read all profiles"
  ON public.profiles FOR SELECT
  USING (public.is_admin_or_admin_barber());

DROP POLICY IF EXISTS "Admins update profiles" ON public.profiles;
CREATE POLICY "Admins update profiles"
  ON public.profiles FOR UPDATE
  USING (public.is_admin_or_admin_barber())
  WITH CHECK (public.is_admin_or_admin_barber());

-- 5. Update appointments RLS policies (accept/reject any client booking request)
DROP POLICY IF EXISTS "Admins manage appointments" ON public.appointments;
CREATE POLICY "Admins manage appointments"
  ON public.appointments FOR ALL
  USING (public.is_admin_or_admin_barber())
  WITH CHECK (public.is_admin_or_admin_barber());

-- 6. Update services RLS policies (add/edit/delete services & sales/discounts)
DROP POLICY IF EXISTS "Admins read all services" ON public.services;
CREATE POLICY "Admins read all services"
  ON public.services FOR SELECT
  USING (public.is_admin_or_admin_barber());

DROP POLICY IF EXISTS "Admins manage services" ON public.services;
CREATE POLICY "Admins manage services"
  ON public.services FOR ALL
  USING (public.is_admin_or_admin_barber())
  WITH CHECK (public.is_admin_or_admin_barber());
