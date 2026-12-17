-- Waitlist deposit system: barber preference + pending/rejected waitlist requests
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS no_waitlist_deposit boolean NOT NULL DEFAULT false;

ALTER TABLE public.waitlist
  ADD COLUMN IF NOT EXISTS deposit_image_url text,
  ADD COLUMN IF NOT EXISTS deposit_amount numeric DEFAULT 30;

-- Allow 'pending' and 'rejected' in waitlist.status if a check constraint exists
DO $$
DECLARE
  c_name text;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.waitlist'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.waitlist DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.waitlist
    ADD CONSTRAINT waitlist_status_check
    CHECK (status IN ('pending', 'waiting', 'in_service', 'done', 'cancelled', 'rejected', 'left'));
END $$;
