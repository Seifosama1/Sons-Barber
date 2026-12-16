-- Support multiple services per appointment booking
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS selected_services jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS total_price numeric;
