-- Migration 034: Allow admin barbers to manage transactions during checkout
DROP POLICY IF EXISTS "Admins manage transactions" ON public.transactions;
CREATE POLICY "Admins manage transactions"
  ON public.transactions FOR ALL
  USING (public.is_admin_or_admin_barber())
  WITH CHECK (public.is_admin_or_admin_barber());
