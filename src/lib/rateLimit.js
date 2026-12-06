/**
 * Client-side rate limiting stored in localStorage.
 * Not a security boundary (server RLS handles that) — purely UX
 * to prevent accidental/intentional button spam.
 */

/**
 * Check how many times an action has been performed within a window,
 * and increment the counter if under the limit.
 *
 * @param {string} key       - Unique key for this action (e.g. 'queue_toggle_barberId_userId')
 * @param {number} maxCount  - Max allowed attempts within the window
 * @param {number} windowMs  - Rolling window in milliseconds (default: 10 minutes)
 * @returns {{ allowed: boolean, remaining: number }}
 */
export function checkRateLimit(key, maxCount, windowMs = 10 * 60 * 1000) {
  const now = Date.now()
  const storageKey = `rl_${key}`

  let record
  try {
    record = JSON.parse(localStorage.getItem(storageKey) || 'null')
  } catch {
    record = null
  }

  // Reset if window has expired or record is malformed
  if (!record || now - record.start > windowMs) {
    record = { start: now, count: 0 }
  }

  if (record.count >= maxCount) {
    const resetIn = Math.ceil((record.start + windowMs - now) / 1000 / 60)
    return { allowed: false, remaining: 0, resetIn }
  }

  record.count += 1
  localStorage.setItem(storageKey, JSON.stringify(record))
  return { allowed: true, remaining: maxCount - record.count, resetIn: 0 }
}

/**
 * Simple cooldown — prevents an action from firing again until
 * a cooldown period has passed (regardless of count).
 *
 * @param {string} key       - Unique key
 * @param {number} cooldownMs - Minimum ms between calls
 * @returns {{ allowed: boolean }}
 */
export function checkCooldown(key, cooldownMs = 2000) {
  const storageKey = `cd_${key}`
  const last = parseInt(localStorage.getItem(storageKey) || '0', 10)
  const now = Date.now()

  if (now - last < cooldownMs) {
    return { allowed: false }
  }

  localStorage.setItem(storageKey, String(now))
  return { allowed: true }
}

/**
 * Auth-specific rate limit: max 5 attempts per 15 minutes per phone.
 */
export function checkAuthRateLimit(phone) {
  const clean = phone.replace(/\s/g, '')
  return checkRateLimit(`auth_${clean}`, 5, 15 * 60 * 1000)
}

/**
 * Queue toggle rate limit: max 2 join+leave cycles per barber per 10 minutes.
 * One "cycle" = one join OR one leave (so 2 joins + 2 leaves = 4 actions total,
 * but we track join actions only since leave is the response).
 * We allow 2 joins per window to match the spec.
 */
export function checkQueueJoinLimit(userId, barberId) {
  return checkRateLimit(`queue_join_${userId}_${barberId}`, 2, 10 * 60 * 1000)
}
