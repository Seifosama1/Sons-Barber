/**
 * Push notification helpers for barbers (Web Push / PWA)
 */
import { supabase, supabaseAdmin } from './supabase'

const VAPID_PUBLIC_KEY  = import.meta.env.VITE_VAPID_PUBLIC_KEY
const SUPABASE_URL      = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

/**
 * Register this device for push notifications.
 * Call once when a barber logs in.
 * Returns { ok: true } on success, { ok: false, reason } on failure.
 */
export async function registerBarberPush(userId) {
  if (!userId) return { ok: false, reason: 'no_user' }
  if (!VAPID_PUBLIC_KEY) {
    console.info('[push] VITE_VAPID_PUBLIC_KEY not set — skipping push registration')
    return { ok: false, reason: 'no_vapid_key' }
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') {
    return { ok: false, reason: 'not_supported' }
  }

  try {
    // 1. Request permission (skip prompt if already granted; on iOS PWA this must be triggered by user tap when 'default')
    let perm = Notification.permission
    if (perm === 'default') {
      perm = await Notification.requestPermission()
    }
    if (perm !== 'granted') return { ok: false, reason: 'permission_denied' }

    // 2. Wait for the service worker
    const reg = await navigator.serviceWorker.ready

    // 3. Subscribe (idempotent — returns existing if already subscribed)
    const existing = await reg.pushManager.getSubscription()
    const sub = existing ?? await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    })

    // 4. Save to Supabase
    const subJson = sub.toJSON()
    const { error } = await supabase
      .from('push_subscriptions')
      .upsert(
        {
          user_id:           userId,
          device_type:       'web',
          token:             sub.endpoint,
          subscription_json: subJson,
          updated_at:        new Date().toISOString(),
        },
        { onConflict: 'user_id,token' }
      )

    if (error) {
      console.warn('[push] Failed to save subscription:', error.message)
      return { ok: false, reason: error.message }
    }

    console.info('[push] ✅ Registered for barber:', userId)
    return { ok: true }
  } catch (err) {
    console.warn('[push] Registration error:', err.message)
    return { ok: false, reason: err.message }
  }
}

/**
 * Call this after a client successfully joins a barber's queue.
 * Triggers the Edge Function to send a push to the barber.
 */
export async function notifyBarberQueueJoin({ barberId, clientName, queueCount }) {
  if (!barberId) return

  try {
    await fetch(`${SUPABASE_URL}/functions/v1/notify-barber-queue`, {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'apikey':        SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({
        barber_id:   barberId,
        client_name: clientName,
        queue_count: queueCount,
      }),
    })
  } catch (err) {
    // Non-blocking — don't break the queue join if push fails
    console.warn('[push] notifyBarberQueueJoin failed:', err.message)
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw     = atob(base64)
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

/**
 * Send a push notification to a client via the Edge Function.
 * Call this after inserting a notification row for the client.
 * @param {{ clientId: string, title: string, body: string, tag?: string }}
 */
export async function notifyClientPush({ clientId, title, body, tag }) {
  if (!clientId || !title) return

  try {
    await fetch(`${SUPABASE_URL}/functions/v1/notify-client`, {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'apikey':        SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ client_id: clientId, title, body, tag }),
    })
  } catch (err) {
    console.warn('[push] notifyClientPush failed:', err.message)
  }
}

/**
 * Send a push notification to all admins when a client submits a booking request.
 * @param {{ clientName?: string, barberName?: string }}
 */
export async function notifyAdminBooking({ clientName, barberName } = {}) {
  const title = 'طلب حجز جديد 📅'
  const body = `${clientName ?? 'عميل جديد'} قدم طلب حجز${barberName ? ` مع ${barberName}` : ''}`

  // 1. Web Push via Supabase Edge Function
  try {
    await fetch(`${SUPABASE_URL}/functions/v1/notify-admin-booking`, {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'apikey':        SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ client_name: clientName, barber_name: barberName }),
    })
  } catch (err) {
    console.warn('[push] notifyAdminBooking web push failed:', err.message)
  }

  // 2. Native Android FCM via /api/send-fcm (server-side role lookup bypasses RLS)
  try {
    await fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetRole: 'admin',
        title,
        body,
        data: { tab: 'dash', url: '/' },
      }),
    })
  } catch (err) {
    console.warn('[push] notifyAdminBooking FCM failed:', err.message)
  }
}

function buildRescheduleRequestText(lang, clientName, oldTime, newTime) {
  return lang === 'en'
    ? {
        title: 'Reschedule Request 📅',
        body: `${clientName} wants to change their appointment from ${oldTime} to ${newTime}`,
      }
    : {
        title: 'طلب إعادة جدولة 📅',
        body: `${clientName} يريد تغيير موعده من ${oldTime} إلى ${newTime}`,
      }
}

/**
 * Notify admin & barber when a client requests an appointment reschedule.
 */
export async function notifyRescheduleRequest({
  clientName,
  oldTime,
  newTime,
  adminUserId,
  barberId,
  appointmentId,
  barberLang = 'ar',
  adminLang = 'ar',
} = {}) {
  const db = supabaseAdmin || supabase
  const adminText = buildRescheduleRequestText(adminLang, clientName, oldTime, newTime)
  const barberText = buildRescheduleRequestText(barberLang, clientName, oldTime, newTime)

  const rows = []
  if (adminUserId) {
    rows.push({
      target_user_id: adminUserId,
      title: adminText.title,
      body: adminText.body,
      type: 'reschedule_requested',
      action_url: appointmentId ? String(appointmentId) : null,
      is_read: false,
    })
  }
  if (barberId) {
    rows.push({
      target_user_id: barberId,
      title: barberText.title,
      body: barberText.body,
      type: 'reschedule_requested',
      action_url: appointmentId ? String(appointmentId) : null,
      is_read: false,
    })
  }

  if (rows.length > 0) {
    try {
      await db.from('notifications').insert(rows)
    } catch (err) {
      console.warn('[push] notifyRescheduleRequest insert failed:', err.message)
    }
  }

  const fcmData = { tab: 'dash', appointment_id: String(appointmentId || '') }

  try {
    await fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetRole: 'admin',
        title: adminText.title,
        body: adminText.body,
        data: fcmData,
      }),
    })
  } catch (err) {
    console.warn('[push] notifyRescheduleRequest admin FCM failed:', err.message)
  }

  if (barberId) {
    try {
      await fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: barberId,
          title: barberText.title,
          body: barberText.body,
          data: fcmData,
        }),
      })
    } catch (err) {
      console.warn('[push] notifyRescheduleRequest barber FCM failed:', err.message)
    }
  }
}

/**
 * Notify client when admin/barber approves or rejects a reschedule request.
 */
export async function notifyRescheduleAction({
  approved,
  clientId,
  newTime,
  originalTime,
  appointmentId,
  clientLang = 'ar',
} = {}) {
  if (!clientId) return

  const isEn = clientLang === 'en'
  const title = approved
    ? (isEn ? 'Reschedule Approved ✅' : 'تم قبول طلب إعادة الجدولة ✅')
    : (isEn ? 'Reschedule Rejected ❌' : 'تم رفض طلب إعادة الجدولة ❌')
  const body = approved
    ? (isEn ? `Your new appointment time is confirmed: ${newTime}` : `تم تأكيد موعدك الجديد: ${newTime}`)
    : (isEn ? `Your original appointment time remains: ${originalTime}` : `سيبقى موعدك الأصلي: ${originalTime}`)

  const db = supabaseAdmin || supabase
  try {
    await db.from('notifications').insert({
      target_user_id: clientId,
      title,
      body,
      type: approved ? 'reschedule_approved' : 'reschedule_rejected',
      action_url: appointmentId ? String(appointmentId) : null,
      is_read: false,
    })
  } catch (err) {
    console.warn('[push] notifyRescheduleAction insert failed:', err.message)
  }

  try {
    await fetch('https://sonsbarber-app.vercel.app/api/send-fcm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUserId: clientId,
        title,
        body,
        data: { tab: 'notifications', appointment_id: String(appointmentId || '') },
      }),
    })
  } catch (err) {
    console.warn('[push] notifyRescheduleAction FCM failed:', err.message)
  }
}
