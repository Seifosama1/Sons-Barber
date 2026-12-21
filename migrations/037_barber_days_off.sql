-- Store scheduled days off (YYYY-MM-DD strings) per barber
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS days_off jsonb NOT NULL DEFAULT '[]'::jsonb;
