// @ts-nocheck
// Supabase Edge Function: verify-otp
// Verifies the 6-digit WhatsApp OTP against otp_verifications,
// enforces max 3 attempts and expiry, and returns a Supabase magiclink token_hash
// so the client can complete sign-in via supabase.auth.verifyOtp().

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const MAX_ATTEMPTS = 3

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  })
}

function normalizeE164(raw: string): string | null {
  const cleaned = String(raw ?? '').replace(/[\s\-()]/g, '')
  if (/^01[0125]\d{8}$/.test(cleaned)) {
    return `+20${cleaned.slice(1)}`
  }
  if (/^201[0125]\d{8}$/.test(cleaned)) {
    return `+${cleaned}`
  }
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return cleaned
  }
  return null
}

function e164ToLocalPhone(e164: string): string {
  if (e164.startsWith('+20') && e164.length === 13) {
    return `0${e164.slice(3)}`
  }
  return e164
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { phone: rawPhone, code, name, email: customEmail, password } = await req.json()
    const phone = normalizeE164(rawPhone)
    const cleanCode = String(code ?? '').trim()

    if (!phone) {
      return json({ error: 'Invalid phone number.' }, 400)
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      return json({ error: 'Please enter a valid 6-digit code.' }, 400)
    }

    const { data: otpRow, error: fetchErr } = await supabase
      .from('otp_verifications')
      .select('*')
      .eq('phone', phone)
      .eq('verified', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (fetchErr) {
      console.error('Fetch OTP error:', fetchErr)
      return json({ error: 'Database error' }, 500)
    }

    if (!otpRow) {
      return json({ error: 'No active verification code found. Please request a new one.' }, 400)
    }

    if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
      return json({ error: 'Verification code has expired. Please request a new one.' }, 400)
    }

    if (otpRow.attempts >= MAX_ATTEMPTS) {
      return json({ error: 'Too many failed attempts. Please request a new code.' }, 429)
    }

    const submittedHash = await sha256Hex(cleanCode)
    if (submittedHash !== otpRow.code_hash) {
      const nextAttempts = otpRow.attempts + 1
      await supabase
        .from('otp_verifications')
        .update({ attempts: nextAttempts })
        .eq('id', otpRow.id)

      const remaining = Math.max(0, MAX_ATTEMPTS - nextAttempts)
      return json({
        error: remaining > 0
          ? `Invalid code. ${remaining} attempt(s) remaining.`
          : 'Too many failed attempts. Please request a new code.',
      }, 400)
    }

    // Mark OTP as verified/consumed
    const { error: updateErr } = await supabase
      .from('otp_verifications')
      .update({ verified: true })
      .eq('id', otpRow.id)

    if (updateErr) {
      console.error('Update OTP verified error:', updateErr)
      return json({ error: 'Failed to consume OTP' }, 500)
    }

    // Map E.164 phone to existing app auth convention (01XXXXXXXXX@sonsbarber.app)
    const localPhone = e164ToLocalPhone(phone)
    const email = `${localPhone}@sonsbarber.app`

    // Check if profile exists; if not, create auth user + profile
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('id, email')
      .eq('phone', localPhone)
      .maybeSingle()

    const targetEmail = existingProfile?.email || (customEmail && String(customEmail).trim()) || email

    if (!existingProfile) {
      const createPayload: Record<string, unknown> = {
        email: targetEmail,
        email_confirm: true,
        user_metadata: {
          name: (name && String(name).trim()) || localPhone,
          phone: localPhone,
        },
      }
      if (password && String(password).length >= 6) {
        createPayload.password = String(password)
      }
      const { data: createdUser, error: createErr } = await supabase.auth.admin.createUser(createPayload)

      if (createErr && !createErr.message?.toLowerCase().includes('already')) {
        console.error('Create user error:', createErr)
        return json({ error: 'Failed to create user account' }, 500)
      }

      if (createdUser?.user?.id) {
        await supabase.from('profiles').upsert({
          id: createdUser.user.id,
          name: (name && String(name).trim()) || localPhone,
          phone: localPhone,
          email: targetEmail,
          role: 'client',
        }, { onConflict: 'id' })
      }
    }

    const { data: linkData, error: linkErr } = await supabase.auth.admin.generateLink({
      type: 'magiclink',
      email: targetEmail,
    })

    if (linkErr || !linkData?.properties?.hashed_token) {
      console.error('Generate link error:', linkErr)
      return json({ error: 'Failed to create login session' }, 500)
    }

    return json({
      success: true,
      token_hash: linkData.properties.hashed_token,
      email: targetEmail,
    })
  } catch (err) {
    console.error('verify-otp error:', err)
    return json({ error: err.message ?? 'Internal server error' }, 500)
  }
})
