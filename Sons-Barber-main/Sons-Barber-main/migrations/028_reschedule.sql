-- =============================================
-- Migration 028: Reschedule Appointment Feature
-- Safe to re-run (IF NOT EXISTS / DROP IF EXISTS)
-- =============================================

-- STEP 1: Add reschedule columns to public.appointments
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS rescheduled_at     timestamptz  DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS reschedule_pending boolean      DEFAULT false,
  ADD COLUMN IF NOT EXISTS rescheduled_by     text         DEFAULT NULL;

-- Update notifications.type CHECK constraint to include reschedule types
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'general','booking_approved','booking_rejected',
    'next_in_queue','offer','system','rating_request',
    'reschedule_requested','reschedule_approved','reschedule_rejected'
  ));

-- Performance index for pending reschedule lookups
CREATE INDEX IF NOT EXISTS idx_appointments_reschedule_pending
  ON public.appointments (barber_id, reschedule_pending)
  WHERE reschedule_pending = true;

-- STEP 2: RLS Policy — allow clients to cancel OR request a reschedule on their own pending/confirmed appointments
DROP POLICY IF EXISTS "Clients cancel own appointments" ON public.appointments;
DROP POLICY IF EXISTS "Clients update own appointments" ON public.appointments;

CREATE POLICY "Clients update own appointments"
  ON public.appointments FOR UPDATE
  USING (
    auth.uid() = client_id
    AND status IN ('pending', 'confirmed')
  )
  WITH CHECK (
    (status = 'cancelled')
    OR (
      reschedule_pending = true
      AND rescheduled_at IS NOT NULL
      AND rescheduled_by = 'client'
    )
  );
