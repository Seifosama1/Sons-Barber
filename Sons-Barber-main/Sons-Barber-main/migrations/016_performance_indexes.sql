-- =============================================
-- Migration 016: Performance indexes
-- Covers every hot query path in the app.
-- All indexes are CREATE INDEX IF NOT EXISTS — safe to re-run.
-- =============================================

-- ── appointments ──────────────────────────────────────────────────────────
-- Client history feed  (client_id + created_at DESC)
CREATE INDEX IF NOT EXISTS idx_appointments_client_created
  ON public.appointments (client_id, created_at DESC);

-- Client next appointment  (client_id + status + scheduled_at)
CREATE INDEX IF NOT EXISTS idx_appointments_client_status_scheduled
  ON public.appointments (client_id, status, scheduled_at ASC);

-- Barber schedule / taken-hours lookup  (barber_id + status + scheduled_at)
CREATE INDEX IF NOT EXISTS idx_appointments_barber_status_scheduled
  ON public.appointments (barber_id, status, scheduled_at ASC);

-- Admin pending bookings count  (status)
CREATE INDEX IF NOT EXISTS idx_appointments_status
  ON public.appointments (status);

-- ── transactions ──────────────────────────────────────────────────────────
-- Client session history  (client_id + created_at DESC)
CREATE INDEX IF NOT EXISTS idx_transactions_client_created
  ON public.transactions (client_id, created_at DESC);

-- ── waitlist ──────────────────────────────────────────────────────────────
-- Barber queue list  (barber_id + status + joined_at ASC)
CREATE INDEX IF NOT EXISTS idx_waitlist_barber_status_joined
  ON public.waitlist (barber_id, status, joined_at ASC);

-- Client own entry lookup  (client_id + barber_id + status)
CREATE INDEX IF NOT EXISTS idx_waitlist_client_barber_status
  ON public.waitlist (client_id, barber_id, status);

-- Admin waiting count  (status)
CREATE INDEX IF NOT EXISTS idx_waitlist_status
  ON public.waitlist (status);

-- ── notifications ─────────────────────────────────────────────────────────
-- Unread count + feed  (target_user_id + is_read + sent_at DESC)
CREATE INDEX IF NOT EXISTS idx_notifications_user_read_sent
  ON public.notifications (target_user_id, is_read, sent_at DESC);

-- ── profiles ──────────────────────────────────────────────────────────────
-- Barber list queries  (role)
CREATE INDEX IF NOT EXISTS idx_profiles_role
  ON public.profiles (role);

-- ── services ──────────────────────────────────────────────────────────────
-- Active services list  (is_active + price ASC)
CREATE INDEX IF NOT EXISTS idx_services_active_price
  ON public.services (is_active, price ASC);

-- ── barber_ratings ────────────────────────────────────────────────────────
-- Rating lookup by client + notification  (client_id + notification_id)
CREATE INDEX IF NOT EXISTS idx_barber_ratings_client_notif
  ON public.barber_ratings (client_id, notification_id);

-- ── portfolio_photos ──────────────────────────────────────────────────────
-- Barber portfolio feed  (barber_id + created_at DESC)
CREATE INDEX IF NOT EXISTS idx_portfolio_photos_barber_created
  ON public.portfolio_photos (barber_id, created_at DESC);
