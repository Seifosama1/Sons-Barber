/**
 * Detects whether the app is running inside a native Capacitor shell (Android/iOS APK/IPA).
 * @returns {boolean}
 */
export function isNativePlatform() {
  if (typeof window === 'undefined') return false
  return Boolean(
    window.Capacitor?.isNativePlatform?.() ||
    window.location.protocol === 'capacitor:'
  )
}

/**
 * Detects whether the current browser is running on an iOS device
 * (iPhone, iPad, iPod, including iPadOS 13+ reporting as MacIntel with touch).
 * @returns {boolean}
 */
export function isIosDevice() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false
  }
  const ua = navigator.userAgent || ''
  const isClassicIos = /iPad|iPhone|iPod/.test(ua) && !window.MSStream
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  return isClassicIos || isIpadOs
}

/**
 * Detects whether the iOS user is inside an in-app browser or non-Safari browser
 * where Safari's "Add to Home Screen" may not be available.
 * @returns {boolean}
 */
export function isIosNonSafariBrowser() {
  if (!isIosDevice() || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  // In-app browsers & third-party iOS browsers
  const nonSafari = /CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram|WhatsApp|Snapchat|Line\/|MicroMessenger/i.test(ua)
  return nonSafari
}

/**
 * Detects whether the app is already running in standalone (installed) mode.
 * @returns {boolean}
 */
export function isStandaloneMode() {
  if (typeof window === 'undefined') return false
  return (
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  )
}
