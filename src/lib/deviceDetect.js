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
