-- =============================================
-- Migration 015: Admin full access to appointments for schedule management
-- Safe to run — uses DROP IF EXISTS before CREATE
-- =============================================

-- 1. Admin INSERT — needed for CrewTab ScheduleSheet to add new bookings
DROP POLICY IF EXISTS "Admins can insert appointments" ON public.appointments;
CREATE POLICY "Admins can insert appointments"
  ON public.appointments FOR INSERT
  WITH CHECK (public.get_my_role() = 'admin');

-- 2. Admin SELECT — needed for DashTab and ScheduleSheet to read all appointments
DROP POLICY IF EXISTS "Admins can read all appointments" ON public.appointments;
CREATE POLICY "Admins can read all appointments"
  ON public.appointments FOR SELECT
  USING (public.get_my_role() = 'admin');

-- 3. Admin DELETE — needed for hard delete if ever used (we use status=cancelled but just in case)
DROP POLICY IF EXISTS "Admins can delete appointments" ON public.appointments;
CREATE POLICY "Admins can delete appointments"
  ON public.appointments FOR DELETE
  USING (public.get_my_role() = 'admin');

-- NOTE: "Admins can update appointments" already exists from migration 002 — do NOT recreate it.
-- NOTE: appointments is already in supabase_realtime from migration 004 — do NOT add it again.

-- 4. Admins need to SELECT profiles (clients list) for the booking form client picker
--    Check if a broad read policy already exists before adding
DROP POLICY IF EXISTS "Admins read all profiles" ON public.profiles;
CREATE POLICY "Admins read all profiles"
  ON public.profiles FOR SELECT
  USING (public.get_my_role() = 'admin');

-- 5. Admins need to SELECT services for the booking form service picker
DROP POLICY IF EXISTS "Admins read all services" ON public.services;
CREATE POLICY "Admins read all services"
  ON public.services FOR SELECT
  USING (public.get_my_role() = 'admin');
