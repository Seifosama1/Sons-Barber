// @ts-nocheck
// Supabase Edge Function: send-otp
// Normalizes phone to E.164, enforces rate limits, stores SHA-256 OTP hash,
// and sends via Meta WhatsApp Cloud API (v21.0).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')!
const WHATSAPP_ACCESS_TOKEN = Deno.env.get('WHATSAPP_ACCESS_TOKEN')!
const WHATSAPP_TEMPLATE_NAME = Deno.env.get('WHATSAPP_TEMPLATE_NAME') ?? 'hello_world'
const WHATSAPP_TEMPLATE_LANG = Deno.env.get('WHATSAPP_TEMPLATE_LANG') ?? 'en_US'

const RESEND_COOLDOWN_SECONDS = 60
const MAX_REQUESTS_PER_HOUR = 5
const OTP_EXPIRY_MINUTES = 5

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

function generateSixDigitOtp(): string {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  return String(100000 + (arr[0] % 900000))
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
    const { phone: rawPhone } = await req.json()
    const phone = normalizeE164(rawPhone)

    if (!phone) {
      return json({ error: 'Invalid phone number. Use E.164 (e.g. +201012345678) or Egyptian 01XXXXXXXXX.' }, 400)
    }

    if (!WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_ACCESS_TOKEN) {
      console.error('Missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN')
      return json({ error: 'WhatsApp service is not configured.' }, 500)
    }

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { data: recentOtps, error: rateErr } = await supabase
      .from('otp_verifications')
      .select('created_at')
      .eq('phone', phone)
      .gte('created_at', oneHourAgo)
      .order('created_at', { ascending: false })

    if (rateErr) {
      console.error('Rate limit query error:', rateErr)
      return json({ error: 'Database error' }, 500)
    }

    if (recentOtps && recentOtps.length >= MAX_REQUESTS_PER_HOUR) {
      return json({ error: 'Too many OTP requests. Please try again in an hour.' }, 429)
    }

    if (recentOtps && recentOtps.length > 0) {
      const lastCreated = new Date(recentOtps[0].created_at).getTime()
      const elapsedSec = Math.floor((Date.now() - lastCreated) / 1000)
      if (elapsedSec < RESEND_COOLDOWN_SECONDS) {
        const retryAfter = RESEND_COOLDOWN_SECONDS - elapsedSec
        return json({ error: `Please wait ${retryAfter}s before requesting another code.`, retryAfter }, 429)
      }
    }

    const code = generateSixDigitOtp()
    const codeHash = await sha256Hex(code)
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString()

    const { error: insertErr } = await supabase
      .from('otp_verifications')
      .insert({
        phone,
        code_hash: codeHash,
        expires_at: expiresAt,
        attempts: 0,
        verified: false,
      })

    if (insertErr) {
      console.error('Insert OTP error:', insertErr)
      return json({ error: 'Failed to store OTP' }, 500)
    }

    const toDigits = phone.replace(/^\+/, '')
    const templatePayload: Record<string, unknown> = {
      name: WHATSAPP_TEMPLATE_NAME,
      language: { code: WHATSAPP_TEMPLATE_LANG },
    }

    // If using an authentication/OTP template (anything other than Meta's default hello_world),
    // pass the 6-digit code as the body parameter and copy-code button parameter.
    if (WHATSAPP_TEMPLATE_NAME !== 'hello_world') {
      templatePayload.components = [
        {
          type: 'body',
          parameters: [{ type: 'text', text: code }],
        },
        {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: code }],
        },
      ]
    }

    const metaUrl = `https://graph.facebook.com/v21.0/${WHATSAPP_PHONE_NUMBER_ID}/messages`
    const metaRes = await fetch(metaUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'template',
        template: templatePayload,
      }),
    })

    const metaBody = await metaRes.text()
    console.log('Meta WhatsApp API response:', metaRes.status, metaBody)

    if (!metaRes.ok) {
      return json({ error: 'Failed to send WhatsApp message', details: metaBody }, 502)
    }

    return json({
      success: true,
      phone,
      expiresInSeconds: OTP_EXPIRY_MINUTES * 60,
      cooldownSeconds: RESEND_COOLDOWN_SECONDS,
    })
  } catch (err) {
    console.error('send-otp error:', err)
    return json({ error: err.message ?? 'Internal server error' }, 500)
  }
})
