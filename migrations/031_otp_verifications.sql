-- Migration 031: WhatsApp OTP Verifications table with strict RLS
-- Only service_role (Edge Functions) can read or write rows.

CREATE TABLE IF NOT EXISTS public.otp_verifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  verified   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_verifications_phone_created
  ON public.otp_verifications (phone, created_at DESC);

ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;

-- Revoke all direct access from anon and authenticated roles;
-- Edge Functions use SUPABASE_SERVICE_ROLE_KEY which bypasses RLS.
REVOKE ALL ON public.otp_verifications FROM anon, authenticated;

-- Explicit deny-all policies for defense in depth
DROP POLICY IF EXISTS "Deny all anon access" ON public.otp_verifications;
CREATE POLICY "Deny all anon access"
  ON public.otp_verifications
  FOR ALL
  TO anon
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "Deny all authenticated access" ON public.otp_verifications;
CREATE POLICY "Deny all authenticated access"
  ON public.otp_verifications
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);
