const SAVED_AUTH_KEY = 'sons_barber_saved_auth'
const AUTO_LOGIN_KEY = 'sons_barber_auto_login'

/**
 * Save user login credentials globally for all roles (client, barber, admin)
 * so they persist across app restarts and never need to re-type on APK.
 */
export function saveUserAuth({ phone, password, role, name, email } = {}) {
  try {
    const existing = getSavedUserAuth() || {}
    const next = {
      phone: phone ?? existing.phone ?? '',
      password: password ?? existing.password ?? '',
      role: role ?? existing.role ?? '',
      name: name ?? existing.name ?? '',
      email: email ?? existing.email ?? '',
      savedAt: Date.now(),
    }
    if (!next.phone || !next.password) return null
    localStorage.setItem(SAVED_AUTH_KEY, JSON.stringify(next))
    localStorage.setItem(AUTO_LOGIN_KEY, 'true')
    return next
  } catch {
    return null
  }
}

/**
 * Retrieve saved user credentials if available.
 */
export function getSavedUserAuth() {
  try {
    const raw = localStorage.getItem(SAVED_AUTH_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed?.phone && parsed?.password ? parsed : null
  } catch {
    return null
  }
}

/**
 * Check whether automatic login on startup is enabled.
 */
export function isAutoLoginEnabled() {
  try {
    return localStorage.getItem(AUTO_LOGIN_KEY) === 'true'
  } catch {
    return false
  }
}

/**
 * Enable or disable automatic login on startup.
 */
export function setAutoLoginEnabled(enabled) {
  try {
    localStorage.setItem(AUTO_LOGIN_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore storage errors
  }
}

/**
 * Clear saved credentials completely.
 */
export function clearSavedUserAuth() {
  try {
    localStorage.removeItem(SAVED_AUTH_KEY)
    localStorage.removeItem(AUTO_LOGIN_KEY)
  } catch {
    // Ignore storage errors
  }
}
