-- Migration 030: Hide other clients' waitlist entries when barber has hide_queue_count = true
-- Clients can still see their own waitlist entry (to know they are registered / cancel),
-- and barbers/admins can still see all waitlist entries.

DROP POLICY IF EXISTS "Anyone can view waitlist" ON public.waitlist;
DROP POLICY IF EXISTS "View waitlist respecting barber privacy" ON public.waitlist;

CREATE POLICY "View waitlist respecting barber privacy"
  ON public.waitlist FOR SELECT
  USING (
    public.get_my_role() IN ('admin', 'barber')
    OR auth.uid() = client_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = waitlist.barber_id
        AND COALESCE(p.hide_queue_count, false) = false
    )
  );
