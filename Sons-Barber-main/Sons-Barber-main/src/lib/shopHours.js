/**
 * Returns true if the current local time is outside [openTime, closeTime).
 * Handles overnight ranges like 09:00 ~ 00:00 (where closeMinutes === 0)
 * as well as standard daytime ranges like 09:00 ~ 22:00.
 */
export function isOutsideWorkingHours(openTime, closeTime) {
  if (!openTime || !closeTime || openTime === closeTime) return false
  const [openH, openM] = openTime.slice(0, 5).split(':').map(Number)
  const [closeH, closeM] = closeTime.slice(0, 5).split(':').map(Number)
  if ([openH, openM, closeH, closeM].some(Number.isNaN)) return false

  const now = new Date()
  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const openMinutes = openH * 60 + openM
  const closeMinutes = closeH * 60 + closeM

  if (openMinutes < closeMinutes) {
    return nowMinutes >= closeMinutes || nowMinutes < openMinutes
  }
  return nowMinutes >= closeMinutes && nowMinutes < openMinutes
}

/**
 * Returns true if shop_settings.is_open is true (admin toggle is the source of truth).
 */
export function isShopCurrentlyOpen(shopSettings) {
  return Boolean(shopSettings?.is_open)
}
