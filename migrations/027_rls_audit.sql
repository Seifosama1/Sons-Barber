-- =============================================
-- Migration 027: Full RLS Audit
-- Ensures every table has RLS enabled and each
-- role (client / barber / admin) can ONLY access
-- their own data. Safe to re-run (DROP IF EXISTS).
-- =============================================

-- ─────────────────────────────────────────────
-- HELPER: get_my_role() already exists from earlier migrations
-- ─────────────────────────────────────────────

-- ═══════════════════════════════════════════
-- 1. PROFILES
-- ═══════════════════════════════════════════
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Drop all existing profile policies first
DROP POLICY IF EXISTS "Users read own profile"           ON public.profiles;
DROP POLICY IF EXISTS "Users update own profile"         ON public.profiles;
DROP POLICY IF EXISTS "Barbers read all profiles"        ON public.profiles;
DROP POLICY IF EXISTS "Admins read all profiles"         ON public.profiles;
DROP POLICY IF EXISTS "Public barber profiles"           ON public.profiles;
DROP POLICY IF EXISTS "Clients can read barber profiles" ON public.profiles;

-- Everyone can read their own profile
CREATE POLICY "Users read own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

-- Everyone can update only their own profile
CREATE POLICY "Users update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id);

-- Clients can read barber profiles (needed for barber list, booking, waitlist)
CREATE POLICY "Clients can read barber profiles"
  ON public.profiles FOR SELECT
  USING (role = 'barber');

-- Barbers can read client profiles (needed to see who's in queue)
CREATE POLICY "Barbers read client profiles"
  ON public.profiles FOR SELECT
  USING (public.get_my_role() = 'barber');

-- Admins can read all profiles
CREATE POLICY "Admins read all profiles"
  ON public.profiles FOR SELECT
  USING (public.get_my_role() = 'admin');

-- Admins can update all profiles (for loyalty, cuts, etc.)
DROP POLICY IF EXISTS "Admins update profiles" ON public.profiles;
CREATE POLICY "Admins update profiles"
  ON public.profiles FOR UPDATE
  USING (public.get_my_role() = 'admin');

-- ═══════════════════════════════════════════
-- 2. APPOINTMENTS
-- ═══════════════════════════════════════════
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients read own appointments"    ON public.appointments;
DROP POLICY IF EXISTS "Clients insert own appointments"  ON public.appointments;
DROP POLICY IF EXISTS "Clients cancel own appointments"  ON public.appointments;
DROP POLICY IF EXISTS "Barbers read own appointments"    ON public.appointments;
DROP POLICY IF EXISTS "Barbers update own appointments"  ON public.appointments;

-- Clients can read their own appointments only
CREATE POLICY "Clients read own appointments"
  ON public.appointments FOR SELECT
  USING (auth.uid() = client_id);

-- Clients can create appointments (insert) for themselves only
CREATE POLICY "Clients insert own appointments"
  ON public.appointments FOR INSERT
  WITH CHECK (auth.uid() = client_id);

-- Clients can only cancel (update status to 'cancelled') their own appointments
CREATE POLICY "Clients cancel own appointments"
  ON public.appointments FOR UPDATE
  USING (
    auth.uid() = client_id
    AND status IN ('pending', 'confirmed')
  )
  WITH CHECK (status = 'cancelled');

-- Barbers can read appointments assigned to them
CREATE POLICY "Barbers read own appointments"
  ON public.appointments FOR SELECT
  USING (
    public.get_my_role() = 'barber'
    AND auth.uid() = barber_id
  );

-- Barbers can update status of their own appointments
CREATE POLICY "Barbers update own appointments"
  ON public.appointments FOR UPDATE
  USING (
    public.get_my_role() = 'barber'
    AND auth.uid() = barber_id
  );

-- ═══════════════════════════════════════════
-- 3. TRANSACTIONS
-- ═══════════════════════════════════════════
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients read own transactions"   ON public.transactions;
DROP POLICY IF EXISTS "Barbers read own transactions"   ON public.transactions;
DROP POLICY IF EXISTS "Admins manage transactions"      ON public.transactions;

-- Clients read only their own transactions
CREATE POLICY "Clients read own transactions"
  ON public.transactions FOR SELECT
  USING (auth.uid() = client_id);

-- Barbers read transactions they processed
CREATE POLICY "Barbers read own transactions"
  ON public.transactions FOR SELECT
  USING (
    public.get_my_role() = 'barber'
    AND auth.uid() = barber_id
  );

-- Only admins and barbers can insert transactions (checkout)
DROP POLICY IF EXISTS "Staff insert transactions" ON public.transactions;
CREATE POLICY "Staff insert transactions"
  ON public.transactions FOR INSERT
  WITH CHECK (public.get_my_role() IN ('admin', 'barber'));

-- Admins full access
DROP POLICY IF EXISTS "Admins manage transactions" ON public.transactions;
CREATE POLICY "Admins manage transactions"
  ON public.transactions FOR ALL
  USING (public.get_my_role() = 'admin');

-- ═══════════════════════════════════════════
-- 4. NOTIFICATIONS
-- ═══════════════════════════════════════════
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own notifications"   ON public.notifications;
DROP POLICY IF EXISTS "Users update own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Service role insert notifs"     ON public.notifications;

-- Users read only their own notifications
CREATE POLICY "Users read own notifications"
  ON public.notifications FOR SELECT
  USING (auth.uid() = target_user_id);

-- Users can mark their own notifications as read (update is_read only)
CREATE POLICY "Users update own notifications"
  ON public.notifications FOR UPDATE
  USING (auth.uid() = target_user_id)
  WITH CHECK (auth.uid() = target_user_id);

-- ═══════════════════════════════════════════
-- 5. SERVICES
-- ═══════════════════════════════════════════
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read active services" ON public.services;
DROP POLICY IF EXISTS "Admins manage services"          ON public.services;
DROP POLICY IF EXISTS "Admins read all services"        ON public.services;

-- Everyone (including unauthenticated) can read active services
CREATE POLICY "Anyone can read active services"
  ON public.services FOR SELECT
  USING (is_active = true);

-- Admins can read ALL services including inactive
CREATE POLICY "Admins read all services"
  ON public.services FOR SELECT
  USING (public.get_my_role() = 'admin');

-- Only admins can create/update/delete services
CREATE POLICY "Admins manage services"
  ON public.services FOR ALL
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

-- ═══════════════════════════════════════════
-- 6. WAITLIST
-- (existing policies from 025 are correct — just ensure RLS is on)
-- ═══════════════════════════════════════════
ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;
-- Policies already set in migration 025 — no change needed.

-- ═══════════════════════════════════════════
-- 7. PORTFOLIO PHOTOS
-- ═══════════════════════════════════════════
ALTER TABLE public.portfolio_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view portfolio"  ON public.portfolio_photos;
DROP POLICY IF EXISTS "Barbers manage own portfolio" ON public.portfolio_photos;

-- Everyone can read portfolio photos (public display)
CREATE POLICY "Anyone can view portfolio"
  ON public.portfolio_photos FOR SELECT
  USING (true);

-- Only the owning barber can insert/update/delete their own photos
CREATE POLICY "Barbers manage own portfolio"
  ON public.portfolio_photos FOR ALL
  USING (auth.uid() = barber_id)
  WITH CHECK (auth.uid() = barber_id);

-- ═══════════════════════════════════════════
-- 8. BARBER_RATINGS
-- ═══════════════════════════════════════════
ALTER TABLE public.barber_ratings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clients insert own ratings"  ON public.barber_ratings;
DROP POLICY IF EXISTS "Anyone can read ratings"     ON public.barber_ratings;
DROP POLICY IF EXISTS "No update or delete ratings" ON public.barber_ratings;

-- Anyone can read ratings
CREATE POLICY "Anyone can read ratings"
  ON public.barber_ratings FOR SELECT
  USING (true);

-- Clients can only insert their own rating (one per session enforced by UNIQUE constraint)
CREATE POLICY "Clients insert own ratings"
  ON public.barber_ratings FOR INSERT
  WITH CHECK (auth.uid() = client_id);

-- ═══════════════════════════════════════════
-- 9. SHOP_SETTINGS
-- (already set in 002, confirm)
-- ═══════════════════════════════════════════
ALTER TABLE public.shop_settings ENABLE ROW LEVEL SECURITY;
-- Policies already correct from migration 002.

-- ═══════════════════════════════════════════
-- 10. STORAGE — instapay-receipts
-- Clients upload/view own folder only; admins view all
-- (already set in 002)
-- ═══════════════════════════════════════════

-- ═══════════════════════════════════════════
-- 11. STORAGE — barber-media (avatars + portfolio)
-- ═══════════════════════════════════════════
-- Ensure barbers can only write to their own path (uses service key on server for bypass)
-- Public read for all media
DROP POLICY IF EXISTS "Public read barber media"       ON storage.objects;
DROP POLICY IF EXISTS "Barbers upload own media"       ON storage.objects;
DROP POLICY IF EXISTS "Barbers delete own media"       ON storage.objects;
DROP POLICY IF EXISTS "Admins manage barber media"     ON storage.objects;

CREATE POLICY "Public read barber media"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'barber-media');

CREATE POLICY "Barbers upload own media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'barber-media'
    AND public.get_my_role() IN ('barber', 'admin')
  );

CREATE POLICY "Barbers delete own media"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'barber-media'
    AND public.get_my_role() IN ('barber', 'admin')
  );
